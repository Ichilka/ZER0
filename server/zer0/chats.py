"""Chats, saved as one JSON file each in the data folder (never in the repo)."""
import json
import re
import uuid
from datetime import datetime
from pathlib import Path

from .files import write_atomic

ID = re.compile(r"[0-9a-f]{32}")


def now() -> float:
    return datetime.now().timestamp()


class Chats:
    def __init__(self, folder: Path):
        self.folder = folder
        self.all: dict[str, dict] = {}
        for file in folder.glob("*.json") if folder.exists() else []:
            try:
                chat = json.loads(file.read_text("utf-8"))
            except (OSError, ValueError):
                continue  # one damaged file must not stop ZER0; it stays on disk
            if isinstance(chat, dict) and chat.get("id") == file.stem:
                self.all[chat["id"]] = chat

    def new(self, text: str) -> dict:
        title = " ".join(text.split())
        chat = {"id": uuid.uuid4().hex, "title": title[:70] + "…" * (len(title) > 70), "created": now(), "updated": now(),
                "provider": "Claude", "session": None, "model": None, "sent": {}, "messages": []}
        self.all[chat["id"]] = chat
        return chat

    def get(self, chat: str) -> dict:
        if chat not in self.all:
            raise ValueError("This chat is gone.")
        return self.all[chat]

    def add(self, chat: dict, who: str, text: str, **more) -> dict:
        message = {"id": uuid.uuid4().hex, "who": who, "text": text, "time": now(), **more}
        chat["messages"].append(message)
        self.save(chat)
        return message

    def save(self, chat: dict, touch: bool = True) -> None:
        if chat["id"] in self.all:
            if touch:
                chat["updated"] = now()
            write_atomic(self.folder / f"{chat['id']}.json", json.dumps(chat, ensure_ascii=False).encode("utf-8"))

    def delete(self, chat: str) -> None:
        del self.all[chat]
        (self.folder / f"{chat}.json").unlink(missing_ok=True)

    def search(self, query: str) -> list[str]:
        words = query.lower().split()
        return [c["id"] for c in self.all.values()
                if all(w in "\n".join([c["title"], *(m["text"] for m in c["messages"])]).lower() for w in words)]


def transcript(chat: dict) -> str:
    """The chat as a note for Archive/Chats."""
    when = datetime.fromtimestamp(chat["created"])
    parts = [f"---\ntype: chat\nai: {chat['provider']}\ndate: {when:%Y-%m-%d}\nfiled_by: ZER0\n---\n# {chat['title']}\n"]
    for m in chat["messages"]:
        files = "".join(f"\n\nAttached: {f['name']}" for f in m.get("files", []))
        parts.append(f"**{'You' if m['who'] == 'you' else 'ZER0'}** · {datetime.fromtimestamp(m['time']):%Y-%m-%d %H:%M}\n\n{m['text']}{files}\n")
    return "\n".join(parts)


def history(chat: dict, before: str, room: int = 16_000) -> str:
    """Earlier messages as text, newest kept, for when the provider lost the conversation."""
    lines, size = [], 0
    earlier = []
    for m in chat["messages"]:
        if m["id"] == before:
            break
        earlier.append(m)
    for m in reversed(earlier):
        line = f"{'User' if m['who'] == 'you' else 'You'}: {m['text']}"
        size += len(line)
        if size > room:
            break
        lines.append(line)
    return "\n\n".join(reversed(lines))
