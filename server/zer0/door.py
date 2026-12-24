"""Who may connect at all. Checked before anything else, on the real network address."""
import ipaddress

LOCAL = {ipaddress.ip_address("127.0.0.1"), ipaddress.ip_address("::1")}


def _address(scope):
    try:
        ip = ipaddress.ip_address(scope["client"][0])
    except (TypeError, KeyError, ValueError):
        return None
    return getattr(ip, "ipv4_mapped", None) or ip


class Door:
    """With a proxy set, only that proxy (over https) and this machine get in. X-Forwarded-Proto counts
    only from them. X-Forwarded-For is never used, so nobody can pretend to be another address."""

    def __init__(self, app, proxy=frozenset()):
        self.app, self.proxy = app, proxy

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)
        peer = _address(scope)
        https = [v for k, v in scope["headers"] if k == b"x-forwarded-proto"] == [b"https"]
        if self.proxy and not (peer in LOCAL or (peer in self.proxy and https)):
            if scope["type"] == "websocket":
                await receive()
                return await send({"type": "websocket.close", "code": 1008})
            text = b"Turn on Force SSL for ZER0 in your proxy." if peer in self.proxy else b"Open ZER0 at its own address."
            await send({"type": "http.response.start", "status": 403, "headers": [(b"content-type", b"text/plain"), (b"content-length", str(len(text)).encode())]})
            return await send({"type": "http.response.body", "body": text})
        if https and (peer in LOCAL or peer in self.proxy):
            scope = {**scope, "scheme": "wss" if scope["type"] == "websocket" else "https"}
        await self.app(scope, receive, send)
