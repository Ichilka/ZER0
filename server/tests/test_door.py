import ipaddress

import pytest

from zer0.config import check_listen
from zer0.door import Door

PROXY = {ipaddress.ip_address("192.168.1.10")}


async def knock(peer, headers=(), kind="http", proxy=PROXY):
    """Returns the scheme the app saw, or what the door sent back."""
    seen, sent = [], []

    async def app(scope, _receive, _send):
        seen.append(scope["scheme"])

    async def receive():
        return {"type": "websocket.connect"}

    async def send(message):
        sent.append(message)
    await Door(app, proxy)({"type": kind, "scheme": "ws" if kind == "websocket" else "http", "client": (peer, 1) if peer else None,
                            "headers": [(k.encode(), v.encode()) for k, v in headers]}, receive, send)
    return seen[0] if seen else sent[0].get("status") or sent[0]["type"]

HTTPS = [("x-forwarded-proto", "https")]


async def test_only_the_proxy_gets_in():
    assert await knock("192.168.1.10", HTTPS) == "https"
    assert await knock("::ffff:192.168.1.10", HTTPS) == "https"
    assert await knock("192.168.1.10", HTTPS, "websocket") == "wss"
    assert await knock("127.0.0.1") == "http"
    for peer in ("192.168.1.77", "8.8.8.8", "127.0.0.2", None):
        assert await knock(peer, HTTPS) == 403
        assert await knock(peer, HTTPS, "websocket") == "websocket.close"


async def test_nobody_can_pretend_to_be_the_proxy():
    fake = [*HTTPS, ("x-forwarded-for", "192.168.1.10"), ("x-real-ip", "127.0.0.1"), ("forwarded", "for=127.0.0.1")]
    assert await knock("192.168.1.77", fake) == 403


async def test_the_proxy_must_use_https():
    assert await knock("192.168.1.10") == 403
    assert await knock("192.168.1.10", [("x-forwarded-proto", "http")]) == 403
    assert await knock("192.168.1.10", [("x-forwarded-proto", "http"), *HTTPS]) == 403


async def test_without_a_proxy_nothing_changes():
    assert await knock("127.0.0.1", HTTPS, proxy=set()) == "https"  # Tailscale on this machine
    assert await knock("192.168.1.77", HTTPS, proxy=set()) == "http"  # not trusted


def test_never_open_without_a_proxy():
    check_listen("127.0.0.1", set())
    check_listen("0.0.0.0", PROXY)
    with pytest.raises(RuntimeError):
        check_listen("0.0.0.0", set())
