"""ZER0's own password. One owner; each device stays signed in for 30 days."""
import hashlib
import hmac
import json
import secrets
import threading
import time
from pathlib import Path

from .files import read_json, write_atomic

DAYS = 30
MIN_LENGTH = 8


def _scrypt(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(password.encode(), salt=salt, n=2**15, r=8, p=1, maxmem=64 * 1024 * 1024)


def read_text(path: Path) -> str:
    return path.read_text("utf-8").strip() if path.exists() else ""


class Auth:
    def __init__(self, path: Path, need_code: bool = False):
        """`need_code`: other devices can reach ZER0, so whoever sets the first password must prove they can read this server."""
        self.path = path
        self._lock = threading.Lock()
        self._data = read_json(path, {"password": None, "sessions": {}})
        self._fails, self._locked_until = 0, 0.0
        self.code_file = path.with_name("setup-code.txt")
        self.need_code = need_code and not self.ready
        if self.need_code and not read_text(self.code_file):
            write_atomic(self.code_file, "-".join("".join(secrets.choice("ABCDEFGHJKMNPQRSTUVWXYZ23456789") for _ in range(4)) for _ in range(3)).encode())

    @property
    def ready(self) -> bool:
        return bool(self._data["password"])

    def _save(self) -> None:
        write_atomic(self.path, json.dumps(self._data).encode())

    def _session(self) -> str:
        now, token = time.time(), secrets.token_urlsafe(32)
        self._data["sessions"] = {k: v for k, v in self._data["sessions"].items() if v > now}
        self._data["sessions"][hashlib.sha256(token.encode()).hexdigest()] = now + DAYS * 86400
        self._save()
        return token

    def _wait(self) -> None:
        wait = self._locked_until - time.monotonic()
        if wait > 0:
            raise ValueError(f"Too many tries. Wait {int(wait) + 1} seconds.")

    def _wrong(self, text: str) -> None:
        self._fails += 1
        if self._fails >= 5:
            self._locked_until = time.monotonic() + min(30 * 2 ** (self._fails - 5), 900)
        raise ValueError(text)

    def create(self, password: str, code: str = "") -> str:
        if len(password) < MIN_LENGTH:
            raise ValueError(f"Use at least {MIN_LENGTH} characters.")
        with self._lock:
            if self.ready:
                raise ValueError("A password is already set.")
            if self.need_code:
                self._wait()
                plain = lambda c: "".join(x for x in c.upper() if x.isalnum()).encode()  # noqa: E731
                want = plain(read_text(self.code_file))
                if not want or not hmac.compare_digest(plain(code), want):
                    self._wrong("That setup code isn't right.")
                self._fails = 0
            salt = secrets.token_bytes(16)
            self._data["password"] = {"salt": salt.hex(), "hash": _scrypt(password, salt).hex()}
            token = self._session()
            self.need_code = False
            self.code_file.unlink(missing_ok=True)
            return token

    def sign_in(self, password: str) -> str:
        with self._lock:  # also makes guesses run one at a time
            self._wait()
            saved = self._data["password"]
            if not saved or not hmac.compare_digest(_scrypt(password, bytes.fromhex(saved["salt"])), bytes.fromhex(saved["hash"])):
                self._wrong("Wrong password.")
            self._fails = 0
            return self._session()

    def change(self, old: str, new: str, token: str) -> None:
        """Set a new password and sign out every other device."""
        if len(new) < MIN_LENGTH:
            raise ValueError(f"Use at least {MIN_LENGTH} characters.")
        self.sign_out(self.sign_in(old))  # checks the old one, with the same limit on guesses
        with self._lock:
            salt, me = secrets.token_bytes(16), hashlib.sha256(token.encode()).hexdigest()
            self._data["password"] = {"salt": salt.hex(), "hash": _scrypt(new, salt).hex()}
            self._data["sessions"] = {k: v for k, v in self._data["sessions"].items() if k == me}
            self._save()

    def check(self, token: str | None) -> bool:
        if not token:
            return False
        return self.alive(hashlib.sha256(token.encode()).hexdigest())

    def alive(self, session: str) -> bool:
        return self._data["sessions"].get(session, 0) > time.time()

    def sign_out(self, token: str | None) -> None:
        with self._lock:
            if token and self._data["sessions"].pop(hashlib.sha256(token.encode()).hexdigest(), None):
                self._save()
