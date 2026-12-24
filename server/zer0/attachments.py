"""Files the user attaches to a prompt."""
import base64
import json
import re
import time
import uuid
from pathlib import Path

from .files import write_atomic
from .librarian import redact

MB = 1024 * 1024
LIMIT = 10 * MB
IMAGES = {b"\x89PNG\r\n\x1a\n": "image/png", b"\xff\xd8\xff": "image/jpeg", b"GIF8": "image/gif"}


def _kind(data: bytes) -> tuple[str, str]:
    for magic, mime in IMAGES.items():
        if data.startswith(magic):
            return "image", mime
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image", "image/webp"
    if data.startswith(b"%PDF-"):
        return "pdf", "application/pdf"
    try:
        if "\0" not in data.decode("utf-8"):
            return "text", "text/plain"
    except UnicodeDecodeError:
        pass
    raise ValueError("ZER0 can attach images, PDFs and text files. This one is something else.")


class Attachments:
    def __init__(self, folder: Path):
        self.folder = folder

    def add(self, name: str, data: bytes) -> dict:
        name = re.sub(r"[\x00-\x1f<>\"]", "", name.replace("\\", "/")).strip("/")[-200:] or "file"
        if not data:
            raise ValueError(f"{name} is empty.")
        kind, mime = _kind(data)
        if len(data) > (4 * MB if kind == "image" else LIMIT if kind == "pdf" else MB):
            raise ValueError(f"{name} is too big. The most is 4 MB for an image, 10 MB for a PDF and 1 MB for text.")
        info = {"id": uuid.uuid4().hex, "name": name, "kind": kind, "mime": mime, "size": len(data)}
        write_atomic(self.folder / info["id"], data)
        write_atomic(self.folder / f"{info['id']}.json", json.dumps(info).encode())
        return info

    def info(self, file: str) -> dict:
        if not re.fullmatch(r"[0-9a-f]{32}", file) or not (self.folder / f"{file}.json").exists():
            raise ValueError("An attached file is gone. Attach it again.")
        return json.loads((self.folder / f"{file}.json").read_text("utf-8"))

    def block(self, info: dict) -> tuple[dict, int]:
        """The file as message content, and how many password-like lines were taken out."""
        data = (self.folder / info["id"]).read_bytes()
        if info["kind"] == "text":
            text, removed = redact(data.decode("utf-8"))
            return {"type": "text", "text": f'<file name="{info["name"]}">\n{text.replace("</file", "< /file")}\n</file>'}, removed
        source = {"type": "base64", "media_type": info["mime"], "data": base64.b64encode(data).decode()}
        return {"type": "image" if info["kind"] == "image" else "document", "source": source}, 0

    def delete(self, files: list[dict]) -> None:
        for f in files:
            for name in (f["id"], f"{f['id']}.json"):
                (self.folder / name).unlink(missing_ok=True)

    def clean(self, used: set[str]) -> None:
        """Remove files that were attached but never sent."""
        for file in self.folder.glob("*") if self.folder.exists() else []:
            if file.name.removesuffix(".json") not in used and file.stat().st_mtime < time.time() - 86400:
                file.unlink(missing_ok=True)
