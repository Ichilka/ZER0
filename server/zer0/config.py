"""Paths and process environment."""
import hashlib
import ipaddress
import os
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = Path(os.environ.get("ZER0_DATA", ROOT / ".data"))
WEB = ROOT / "web" / "dist"
# Claude Code's own settings and conversation files: outside the repo and outside the vault.
CLAUDE_HOME = Path(os.environ.get("ZER0_CLAUDE_HOME", Path.home() / ".zer0" / "claude"))
# Set by the server install, where ZER0 runs as a service.
SERVICE = bool(os.environ.get("ZER0_SERVICE"))
# The Proxmox container's number, written by deploy/proxmox.sh.
CTID = os.environ.get("ZER0_CTID", "") if os.environ.get("ZER0_CTID", "").isdigit() else ""
# New vaults go here unless the user picks another folder.
BRAINS = Path(os.environ.get("ZER0_BRAINS", Path.home() / "ZER0"))
HOSTS = [h.strip().lower() for h in os.environ.get("ZER0_HOSTS", "127.0.0.1,localhost").split(",") if h.strip()]
# Other devices can reach this ZER0: the first password needs a code, and only listed folders can be opened.
SHARED = any(h not in ("127.0.0.1", "localhost") for h in HOSTS)
FOLDERS = [Path(p) for p in os.environ.get("ZER0_FOLDERS", str(BRAINS) if SHARED else "").split(os.pathsep) if p]

# A reverse proxy on another machine, such as Nginx Proxy Manager. Only it and this machine may connect.
PROXY = {ipaddress.ip_address(p.strip()) for p in os.environ.get("ZER0_PROXY", "").split(",") if p.strip()}


def check_listen(listen: str, proxy: set) -> None:
    """Never open the port to the network without knowing which proxy may use it."""
    if listen not in ("127.0.0.1", "::1", "localhost") and not proxy:
        raise RuntimeError("ZER0_LISTEN opens ZER0 to the network, but ZER0_PROXY is empty. Use: zer0 proxy NAME PROXY-IP")


check_listen(os.environ.get("ZER0_LISTEN", "127.0.0.1"), PROXY)


def clean_environment(env=os.environ) -> None:
    """Drop inherited Claude settings, so ZER0 only uses what was set up for it and
    some other key on this machine can never be billed by accident."""
    for key in list(env):
        if key.upper().startswith(("ANTHROPIC_", "CLAUDE")):
            del env[key]


def brain_data(vault: Path) -> Path:
    """Chats, filings and local-only rules belong to one vault, so Undo never touches another."""
    return DATA / "brains" / hashlib.sha256(os.path.normcase(vault.resolve()).encode()).hexdigest()[:12]


def vault_path(saved: str = "") -> Path:
    """ZER0_VAULT, else the vault chosen in ZER0, else a private copy of the made-up sample brain."""
    if chosen := os.environ.get("ZER0_VAULT"):
        path = Path(chosen)
        if not path.is_dir():
            raise RuntimeError(f"ZER0_VAULT is not a folder: {path}")
        return path
    if saved:
        if not Path(saved).is_dir():  # never fall back quietly: chats would be filed in the wrong place
            raise RuntimeError(f"Your vault folder is missing: {saved}. Connect its drive and start ZER0 again, or set ZER0_VAULT to where it is now.")
        return Path(saved)
    path = DATA / "Sample Brain"
    if not path.exists():
        shutil.copytree(ROOT / "sample-vault", path)
    return path
