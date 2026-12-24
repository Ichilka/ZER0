"""Which web addresses the Research Helper may open. It reads pages from strangers, so it must
never be talked into opening something on the home network."""
import ipaddress
import socket
from urllib.parse import urlsplit


def public_address(url: str) -> bool:
    try:
        parts = urlsplit(str(url))
        host = (parts.hostname or "").rstrip(".").lower()
        if parts.scheme not in ("http", "https") or parts.username or parts.password or "." not in host:
            return False
        if host.endswith((".local", ".lan", ".internal", ".home", ".localhost", ".arpa")):
            return False
        found = {a[4][0] for a in socket.getaddrinfo(host, parts.port or 443, proto=socket.IPPROTO_TCP)}
        return bool(found) and all(ipaddress.ip_address(a.split("%")[0]).is_global for a in found)
    except (ValueError, OSError):
        return False
