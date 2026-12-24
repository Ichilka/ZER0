"""Phone alerts, the setup code and the folder limit."""
import json
import time

import pytest
from cryptography.hazmat.primitives.asymmetric import ec

from test_chat import make, until, vault  # noqa: F401
from zer0 import setup
from zer0.auth import Auth
from zer0.push import CURVE, Push, b64, encrypt, quiet_now, session, unb64, _raw


def test_encryption_matches_the_official_example():
    mine = ec.derive_private_key(int.from_bytes(unb64("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"), "big"), CURVE)
    out = encrypt(b"When I grow up, I want to be a watermelon", unb64("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
                  unb64("BTBZMqHH6r4Tts7J_aSIgg"), mine, unb64("DGv6ra1nlYgDCS1FRnbzlw"))
    assert out == unb64("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8") + unb64(
                        "8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ")


def phone(url="https://web.push.apple.com/x"):
    return {"endpoint": url, "keys": {"p256dh": b64(_raw(ec.generate_private_key(CURVE).public_key())), "auth": b64(b"0" * 16)}}


@pytest.fixture
def push(tmp_path):
    sent = []
    p = Push(tmp_path / "push.json", send=lambda url, body, headers: sent.append((url, headers["Urgency"])) or 201)
    p.sent = sent
    p.add(phone(), "token", "UTC", "iPhone")
    return p


def test_only_real_push_services(push):
    for url in ("http://web.push.apple.com/x", "https://evil.example/x", "https://push.apple.com.evil.example/x", "https://127.0.0.1/x", "https://web.push.apple.com:8080/x",
                "https://evil.example#.push.apple.com", "https://a@evil.example/.push.apple.com"):
        with pytest.raises(ValueError):
            push.add(phone(url), "t", "UTC", "x")
    for bad in ({}, {"endpoint": "https://web.push.apple.com/x", "keys": {"p256dh": "AA", "auth": "AA"}}):
        with pytest.raises(ValueError):
            push.add(bad, "t", "UTC", "x")
    with pytest.raises(ValueError):
        push.add(phone(), "t", "Mars/Base", "x")
    assert len(push.phones()) == 1


def test_a_phone_stops_with_its_sign_in(tmp_path, push):
    a = Auth(tmp_path / "auth.json")
    token = a.create("a test password")
    push.alive = a.alive
    push.add(phone("https://fcm.googleapis.com/y"), token, "UTC", "Pixel")
    assert [p["name"] for p in push.phones()] == ["Pixel"]
    a.sign_out(token)
    assert not push.phones() and not Push(push.path).phones()


def test_a_removed_app_is_forgotten(push):
    push.send = lambda *_: 410
    push.tell(push.phones()[0], "a", "b", "c")
    assert not push.phones()


class FakeHub:
    def __init__(self, quiet=""):
        self.items, self.quiet = [], quiet
        self.on = {"pop": False, "sound": False, "needs": True, "fail": True, "usage": True, "done": True}
        self.settings = self

    def alerts(self):
        return self.items

    def get(self, key):
        return self.on if key == "alerts" else self.quiet

    def add(self, kind, id_):
        self.items.append({"id": id_, "kind": kind, "title": "t", "text": "x", "time": time.time()})


async def test_new_things_are_told_once(push):
    h = FakeHub()
    h.add("done", "old")
    await push.check(h, False)
    assert not push.sent  # already there when the phone joined
    h.add("needs", "c1")
    h.add("done", "s1")
    await push.check(h, False)
    await push.check(h, False)
    assert push.sent == [("https://web.push.apple.com/x", "high")]
    h.on["done"] = False
    h.add("done", "s2")
    await push.check(h, False)
    assert len(push.sent) == 1


async def test_no_buzz_while_looking_unless_left_open(push):
    h = FakeHub()
    await push.check(h, True)
    h.add("needs", "c1")
    h.add("done", "s1")
    await push.check(h, True)
    assert not push.sent
    push._seen["c1"] -= 60
    await push.check(h, True)
    await push.check(h, False)
    assert len(push.sent) == 1


async def test_quiet_hours_wait_until_morning(push, monkeypatch):
    h, night = FakeHub("22-7"), [True]
    monkeypatch.setattr("zer0.push.quiet_now", lambda *_: night[0])
    await push.check(h, False)
    h.add("done", "s1")
    h.add("needs", "gone")
    await push.check(h, False)
    h.items.pop()  # answered on the computer
    assert not push.sent
    night[0] = False
    await push.check(h, False)
    assert push.sent == [("https://web.push.apple.com/x", "normal")]
    assert quiet_now("22-7", "UTC", 23) and quiet_now("22-7", "UTC", 6) and not quiet_now("22-7", "UTC", 7)


async def test_the_hub_reports_cards_and_limits(make):  # noqa: F811
    h = make()
    h.cards["a"] = {"id": "a", "chat": "x", "text": "Move 2 notes into Archive."}
    h.usage = {"limits": {"five_hour": {"percent": 95, "resets": time.time() + 3600}}}
    assert {a["kind"] for a in h.alerts()} == {"needs", "usage"}
    h.cards.clear()
    await h.close()


# --- other devices ---

def test_first_password_needs_the_code(tmp_path):
    a = Auth(tmp_path / "auth.json", need_code=True)
    code = a.code_file.read_text()
    with pytest.raises(ValueError, match="setup code"):
        a.create("a test password")
    assert Auth(tmp_path / "auth.json", need_code=True).code_file.read_text() == code  # the same after a restart
    assert a.create("a test password", code.lower().replace("-", " ")) and not a.code_file.exists()
    assert not Auth(tmp_path / "auth.json", need_code=True).need_code


def test_code_guesses_are_limited(tmp_path):
    a = Auth(tmp_path / "auth.json", need_code=True)
    for _ in range(5):
        with pytest.raises(ValueError, match="right"):
            a.create("a test password", "AAAA")
    with pytest.raises(ValueError, match="Too many"):
        a.create("a test password", a.code_file.read_text())


def test_server_folders_are_limited(tmp_path, monkeypatch):
    brains, other = tmp_path / "brains", tmp_path / "other"
    for p in (brains / "Mine", other):
        p.mkdir(parents=True)
    monkeypatch.setattr(setup, "OPEN", [brains])
    monkeypatch.setattr(setup, "BRAINS", brains)
    assert [f["path"] for f in setup.folders("")["folders"]] == [str(brains)]
    assert setup.folders(str(brains))["up"] == "" and setup.look(str(brains / "Mine"))["notes"] == 0
    for bad in (str(tmp_path), str(other), str(brains / ".." / "other")):
        with pytest.raises(ValueError):
            setup.folders(bad)
        with pytest.raises(ValueError):
            setup.look(bad)
        with pytest.raises(ValueError):
            setup.new_vault("X", bad)
