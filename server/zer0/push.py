"""Phone alerts by Web Push. The text is encrypted for the phone itself (RFC 8291), so Apple,
Google and Mozilla only carry it. Each phone belongs to one sign-in and stops when that ends."""
import asyncio
import base64
import hashlib
import json
import logging
import os
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import jwt
from cryptography.hazmat.primitives import hashes, hmac, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from .files import read_json, write_atomic

# The only places ZER0 may send to: the push services of Chrome, Safari, Firefox and Edge.
SERVICES = ("fcm.googleapis.com", ".push.apple.com", "updates.push.services.mozilla.com", ".notify.windows.com")
# Push services want a contact address. Ours says nothing about the owner.
CONTACT = os.environ.get("ZER0_PUSH_CONTACT", "https://example.com")
CURVE = ec.SECP256R1()
FRESH, WAIT = 12 * 3600, 30


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _raw(key) -> bytes:
    return key.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)


def _hmac(key: bytes, data: bytes) -> bytes:
    h = hmac.HMAC(key, hashes.SHA256())
    h.update(data)
    return h.finalize()


def encrypt(text: bytes, phone: bytes, secret: bytes, mine: ec.EllipticCurvePrivateKey | None = None, salt: bytes | None = None) -> bytes:
    """RFC 8291 with one RFC 8188 record. `mine` and `salt` are only given by the test."""
    mine, salt = mine or ec.generate_private_key(CURVE), salt or os.urandom(16)
    shared = mine.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(CURVE, phone))
    me = _raw(mine.public_key())
    ikm = _hmac(_hmac(secret, shared), b"WebPush: info\0" + phone + me + b"\x01")
    prk = _hmac(salt, ikm)
    key, nonce = _hmac(prk, b"Content-Encoding: aes128gcm\0\x01")[:16], _hmac(prk, b"Content-Encoding: nonce\0\x01")[:12]
    return salt + (4096).to_bytes(4, "big") + bytes([len(me)]) + me + AESGCM(key).encrypt(nonce, text + b"\x02", None)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_):
        return None


def post(url: str, body: bytes, headers: dict) -> int:
    try:
        with urllib.request.build_opener(_NoRedirect).open(urllib.request.Request(url, body, headers, method="POST"), timeout=10) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code
    except OSError:
        return 0


def session(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class Push:
    def __init__(self, path: Path, alive=lambda _session: True, send=post):
        self.path, self.alive, self.send = path, alive, send
        self._lock = threading.RLock()
        self._data = read_json(path, None) or {"key": "", "phones": []}
        if not self._data["key"]:
            self._data["key"] = ec.generate_private_key(CURVE).private_bytes(
                serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
            self._save()
        self._key = serialization.load_pem_private_key(self._data["key"].encode(), None)
        self.told: dict[str, set[str]] = {}  # per phone: what it already heard about
        self._seen: dict[str, float] = {}

    def _save(self) -> None:
        write_atomic(self.path, json.dumps(self._data).encode())

    @property
    def key(self) -> str:
        return b64(_raw(self._key.public_key()))

    def phones(self) -> list[dict]:
        """Phones whose sign-in still counts. The others are forgotten."""
        with self._lock:
            live = [p for p in self._data["phones"] if self.alive(p["session"])]
            if len(live) != len(self._data["phones"]):
                self._data["phones"] = live
                self._save()
            return live

    def add(self, sub: dict, token: str, zone: str, name: str) -> None:
        try:
            url, keys = str(sub["endpoint"]), sub["keys"]
            host = urlsplit(url).hostname or ""
            phone, secret = unb64(keys["p256dh"]), unb64(keys["auth"])
            ec.EllipticCurvePublicKey.from_encoded_point(CURVE, phone)
            ZoneInfo(zone)
            good = url.startswith("https://") and len(url) < 2000 and len(secret) == 16 and urlsplit(url).port in (None, 443) and any(
                host.endswith(s) if s[0] == "." else host == s for s in SERVICES)
        except (KeyError, TypeError, ValueError, OSError):
            good = False
        if not good:
            raise ValueError("ZER0 can't send alerts to this browser.")
        with self._lock:
            rest = [p for p in self._data["phones"] if p["url"] != url]
            if len(rest) >= 20:
                raise ValueError("20 devices already get alerts. Turn one off first.")
            self._data["phones"] = [*rest, {"url": url, "key": keys["p256dh"], "auth": keys["auth"], "zone": zone, "name": name[:40], "session": session(token)}]
            self._save()

    def remove(self, url: str) -> None:
        with self._lock:
            self._data["phones"] = [p for p in self._data["phones"] if p["url"] != url]
            self._save()

    def tell(self, phone: dict, title: str, text: str, tag: str, urgent: bool = False) -> int:
        body = json.dumps({"title": title[:100], "body": text[:300], "tag": tag}).encode()
        at = urlsplit(phone["url"])
        proof = jwt.encode({"aud": f"https://{at.netloc}", "exp": int(time.time()) + 3600, "sub": CONTACT}, self._key, "ES256")
        status = self.send(phone["url"], encrypt(body, unb64(phone["key"]), unb64(phone["auth"])), {
            "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", "TTL": "43200", "Urgency": "high" if urgent else "normal",
            "Authorization": f"vapid t={proof}, k={self.key}"})
        if status in (404, 410):  # the app was removed or alerts were switched off on the phone
            self.remove(phone["url"])
        elif not 200 <= status < 300:
            logging.getLogger("uvicorn.error").warning("A phone alert was not accepted (%s, status %s)", at.hostname, status)
        return status

    async def check(self, hub, watched: bool) -> None:
        """Tell each phone what is new. `watched`: ZER0 is open on a screen right now."""
        items, now = hub.alerts(), time.time()
        ids = {i["id"] for i in items}
        self._seen = {i: self._seen.get(i, now) for i in ids}
        phones, on, quiet = self.phones(), hub.settings.get("alerts"), hub.settings.get("quiet")
        for url in self.told.keys() - {p["url"] for p in phones}:
            del self.told[url]
        for phone in phones:
            told = self.told.setdefault(phone["url"], set(ids))  # a new phone starts with a clean slate
            told &= ids
            fresh = [i for i in items if i["id"] not in told]
            if not fresh:
                continue
            if watched:  # it is on screen already; only a card left unanswered is worth a buzz
                told |= {i["id"] for i in fresh if i["kind"] != "needs"}
                fresh = [i for i in fresh if i["kind"] == "needs" and now - self._seen[i["id"]] > WAIT]
            told |= {i["id"] for i in fresh if not on[i["kind"]] or now - i["time"] > FRESH}
            if quiet and quiet_now(quiet, phone["zone"]):
                continue  # what is still open in the morning is sent then
            fresh = [i for i in fresh if i["id"] not in told]
            if not fresh:
                continue
            told |= {i["id"] for i in fresh}
            first = min(fresh, key=lambda i: ("needs", "fail", "usage", "done").index(i["kind"]))
            text = first["text"] + (f" And {len(fresh) - 1} more." if len(fresh) > 1 else "")
            await asyncio.to_thread(self.tell, phone, first["title"], text, first["id"], first["kind"] == "needs")


def quiet_now(quiet: str, zone: str, hour: int | None = None) -> bool:
    start, end = map(int, quiet.split("-"))
    hour = datetime.now(ZoneInfo(zone)).hour if hour is None else hour
    return hour >= start or hour < end
