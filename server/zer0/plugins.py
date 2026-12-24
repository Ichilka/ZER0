"""Community panels: one HTML file each. A panel is a stranger's code, so it runs in a sealed frame:
no sign-in, no network, no way to call ZER0. It only receives the small summary the page hands it."""
import re
from pathlib import Path

from .files import write_atomic

LIMIT, MOST = 200_000, 20
# `sandbox` here too, so opening the address directly is just as sealed.
POLICY = ("sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; "
          "base-uri 'none'; form-action 'none'; frame-ancestors 'self'")
ID = re.compile(r"[a-z0-9][a-z0-9-]{0,30}")
TITLE = re.compile(r"<title>(.*?)</title>", re.I | re.S)
ABOUT = re.compile(r'<meta\s+name="description"\s+content="([^"]*)"', re.I)
EXAMPLE = Path(__file__).parent / "defaults" / "example-panel.html"


class Plugins:
    def __init__(self, data: Path):
        self.folder = data / "plugins"

    def path(self, pid: str) -> Path:
        path = self.folder / f"{pid}.html"
        if not ID.fullmatch(pid) or not path.is_file():
            raise ValueError("There is no such panel.")
        return path

    def list(self) -> list[dict]:
        out = []
        for path in sorted(self.folder.glob("*.html")) if self.folder.is_dir() else []:
            if ID.fullmatch(path.stem):
                head = path.read_text("utf-8", "replace")[:4000]
                title, about = TITLE.search(head), ABOUT.search(head)
                out.append({"id": path.stem, "name": " ".join((title[1] if title else path.stem).split())[:40], "about": (about[1] if about else "")[:160]})
        return out

    def add(self, html: str) -> str:
        if not html.strip() or len(html.encode("utf-8")) > LIMIT:
            raise ValueError("A panel is one HTML file of up to 200 KB.")
        title = TITLE.search(html)
        pid = re.sub(r"[^a-z0-9]+", "-", (title[1] if title else "").lower()).strip("-")[:30]
        if not pid:
            raise ValueError("The file needs a <title>, which becomes the panel's name.")
        if not (self.folder / f"{pid}.html").exists() and len(self.list()) >= MOST:
            raise ValueError("That's too many panels. Remove one first.")
        write_atomic(self.folder / f"{pid}.html", html.encode("utf-8"))
        return pid

    def remove(self, pid: str) -> None:
        self.path(pid).unlink()
