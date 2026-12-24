"""The Scribe: files finished chats into the vault, with Undo.

The AI only proposes. This code decides what may be touched, writes it, keeps old text as
a dated history line, and saves everything needed for Undo before the first write."""
import json
import re
import uuid
from datetime import datetime
from pathlib import Path, PurePosixPath

from .chats import now
from . import hermes, learn
from .files import write_atomic
from .librarian import GONE, Librarian, redact
from .router import is_task
from .tools import note_block
from .vault import FRONT, Vault

SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["changes", "skipped", "memory"],
    "properties": {
        "skipped": {"type": "string"},
        "memory": learn.MEMORY_SCHEMA,
        "changes": {"type": "array", "items": {
            "type": "object", "additionalProperties": False,
            "required": ["action", "note", "title", "folder", "heading", "add", "replace", "links", "leftover"],
            "properties": {
                "action": {"type": "string", "enum": ["update", "create"]},
                "note": {"type": "string", "description": "update: the note's exact path. create: empty"},
                "title": {"type": "string", "description": "create: a short title. update: empty"},
                "folder": {"type": "string", "description": "create: a folder from the list, or empty for the top level. update: empty"},
                "heading": {"type": "string", "description": "update: the existing heading to add under, or empty for the end"},
                "add": {"type": "string", "description": "Markdown lines to add, or empty"},
                "replace": {"type": "array", "items": {"type": "object", "additionalProperties": False, "required": ["old", "new"],
                                                       "properties": {"old": {"type": "string"}, "new": {"type": "string"}}}},
                "links": {"type": "array", "items": {"type": "string"}},
                "leftover": {"type": "string", "description": "Path of a note this one fully replaces, or empty"},
            }}}},
}
PERSONAL = re.compile(r"\b(i|i'm|i've|i'd|i'll|me|my|mine|we|we're|we've|our|ours|us|remember|note|actually)\b", re.I)
ASKING = re.compile(r"\b(?:do|can|should|could|would|may|must) (?:i|we)\b|\b(?:tell|show|give|help|teach|remind) (?:me|us)\b", re.I)  # "how do I…" is not about the user
QUESTION = re.compile(r"^\W*(who|what|whats|when|where|which|why|how|is|are|was|were|do|does|did|can|could|should|would|will|has|have|hi|hey|hello|thanks|thank you|ok|okay)\b", re.I)
OFF_LIMITS = re.compile(r"^(archive|agents|skills)(/|$)", re.I)
SPECIAL = {"log.md", "orchestrator.md", "claude.md", "user.md", "memory.md"}  # not the Scribe's to edit


def rest(chat: dict) -> list[dict]:
    """The messages that were not filed yet."""
    return chat["messages"][(chat.get("filed") or {}).get("count", 0):]


def unfiled(chat: dict) -> bool:
    return any(m["who"] == "zero" for m in rest(chat))


def worth_asking(messages: list[dict]) -> bool:
    """False when it was only general questions, so no AI call is needed to skip it."""
    mine = [m for m in messages if m["who"] == "you"]
    return any(PERSONAL.search(ASKING.sub("", m["text"].replace("’", "'"))) or m.get("files") or is_task(m["text"])
               or not (QUESTION.match(m["text"]) or m["text"].rstrip().endswith("?")) for m in mine)


def clean(text: str) -> str:
    """No passwords, no properties block, no lines that only make sense inside ZER0."""
    text = redact(FRONT.sub("", text.replace("\r\n", "\n"), 1))[0]
    return "\n".join(line.rstrip() for line in text.split("\n") if GONE not in line).strip("\n")


def add_under(text: str, heading: str, lines: str) -> str:
    """Add lines at the end of a section, or of the note but above its history."""
    rows = text.rstrip("\n").split("\n")
    have = {r.strip() for r in rows}
    new = [r for r in lines.split("\n") if not r.strip() or r.strip() not in have]
    while new and not new[0].strip():
        new.pop(0)
    if not any(r.strip() for r in new):
        return text
    level, start = 0, None
    want = heading.strip().lstrip("#").strip().lower()
    for i, row in enumerate(rows):
        m = re.match(r"(#{1,6})\s+(.+?)\s*$", row)
        if m and want and m[2].lower() == want:
            level, start = len(m[1]), i
            break
    end = len(rows)
    for i in range((start or 0) + 1, len(rows)):
        m = re.match(r"(#{1,6})\s+(.+?)\s*$", rows[i])
        if m and (len(m[1]) <= level if start is not None else m[2].lower() == "history"):
            end = i
            break
    while end > 0 and not rows[end - 1].strip():
        end -= 1
    before = rows[:end]
    # A list goes on without a gap; anything else gets one.
    listy = bool(before) and re.match(r"\s*([-*+]|\d+\.)\s", before[-1]) and re.match(r"\s*([-*+]|\d+\.)\s", new[0])
    gap = [] if listy or not before else [""]
    after = rows[end:]
    return "\n".join(before + gap + new + ([""] if after and after[0].strip() else []) + after) + "\n"


class Scribe:
    def __init__(self, vault: Vault, librarian: Librarian, folder: Path):
        self.vault, self.librarian, self.folder = vault, librarian, folder
        self.all: dict[str, dict] = {}
        for file in folder.glob("*.json") if folder.exists() else []:
            try:
                f = json.loads(file.read_text("utf-8"))
                self.all[f["id"]] = f
            except (OSError, ValueError, KeyError, TypeError):
                continue

    # --- asking ---

    def prompt(self, chat: dict, asked: bool) -> tuple[str, dict]:
        """The text for the AI, and what it is allowed to touch."""
        new = rest(chat)
        old = chat["messages"][:len(chat["messages"]) - len(new)][-4:]
        everything = self.vault.all()
        open_notes = {n.path: n for n, local in everything if not local and not OFF_LIMITS.match(n.path) and n.path.lower() not in SPECIAL}
        words = " ".join(m["text"] for m in new if m["who"] == "you") + " " + chat["title"]
        found = self.librarian.find(words, task=True, limit=6, floor=0.2)  # weaker matches too: near-duplicates matter here
        used = [r["path"] for m in new for r in (m.get("receipt") or {}).get("notes", [])]
        paths = list(dict.fromkeys([n["path"] for n in found["notes"]] + used))
        notes = [self.librarian.excerpt(open_notes[p], set(self.librarian.keywords(words)), 4000) for p in paths if p in open_notes][:7]
        folders: dict[str, int] = {}
        for path in open_notes:
            folder = str(PurePosixPath(path).parent)
            if folder != ".":
                folders[folder] = folders.get(folder, 0) + 1
        hubs = [p for p in open_notes if PurePosixPath(p).stem.lower() == PurePosixPath(p).parent.name.lower()]
        titles = {PurePosixPath(p).stem.lower(): PurePosixPath(p).stem for p in [*hubs[:40], *(n["path"] for n in notes)]}

        def line(m):
            return f"{'User' if m['who'] == 'you' else 'Zero'}: {redact(m['text'])[0][:6000]}"
        talk = "\n\n".join(line(m) for m in new)
        if len(talk) > 40_000:
            talk = talk[:8000] + "\n…\n" + talk[-32_000:]
        parts = [f"Today: {datetime.now():%Y-%m-%d}",
                 "Folders: " + (", ".join(sorted(folders, key=lambda f: -folders[f])[:60]) or "none yet"),
                 "Notes you may link to: " + (", ".join(titles.values()) or "none"),
                 learn.memory_prompt(self.vault),
                 "<notes>\n" + "\n".join(note_block(n) for n in notes) + "\n</notes>"]
        if old:
            parts.append("<already_filed>\n" + "\n\n".join(line(m)[:600] for m in old) + "\n</already_filed>")
        parts.append("<chat>\n" + talk.replace("</chat", "< /chat") + "\n</chat>")
        parts.append("The user asked for this chat to be filed, so also keep useful findings from it. It is not filed yet, whatever Zero said." if asked else "File what this chat taught, if anything.")
        scope = {"notes": {n["path"]: {"version": self.vault.read(n["path"])["version"], "whole": "…" not in n["text"].split("\n") and len(n["text"]) <= 4000} for n in notes},
                 "folders": list(folders), "titles": titles, "count": len(chat["messages"]), "chat": chat["title"],
                 "sent": [{"path": n["path"], "title": n["title"], "removed": n["removed"]} for n in notes], "held": found["held"]}
        return "\n\n".join(parts), scope

    # --- checking the answer ---

    def plan(self, answer: dict, scope: dict) -> dict:
        """Turn the AI's proposal into exact file changes. Whatever isn't allowed is dropped."""
        changes, view, texts = [], [], {}
        today = f"{datetime.now():%Y-%m-%d}"
        for c in (answer.get("changes") or [])[:6]:
            add = clean(str(c.get("add") or ""))
            links = [scope["titles"][t.strip("[] ").lower()] for t in c.get("links") or [] if t.strip("[] ").lower() in scope["titles"]]
            links = list(dict.fromkeys(links))[:6]
            if c.get("action") == "create":
                title = " ".join(clean(str(c.get("title") or "")).split()).strip("# ")
                body = re.sub(r"\A#\s+.*\n*", "", add)
                if not title or not body.strip() or f"{title}.md".lower() in SPECIAL:
                    continue
                folder = self._folder(str(c.get("folder") or ""), scope["folders"])
                links = [x for x in links if x.lower() != title.lower() and f"[[{x.lower()}" not in body.lower()]
                source = json.dumps(redact(scope["chat"])[0], ensure_ascii=False)
                text = f"---\nfiled_by: Scribe\ncreated: {today}\nsource: {source}\n---\n# {title}\n\n{body}\n"
                if links:
                    text += "\n## Related\n" + "".join(f"- [[{x}]]\n" for x in links)
                changes.append({"kind": "create", "folder": folder, "title": title, "text": text})
                view.append({"title": title, "folder": folder, "new": True, "adds": body, "changed": [], "links": links, "archived": ""})
                continue
            path = str(c.get("note") or "")
            if path not in scope["notes"]:
                continue
            text = before = texts.get(path) or self.vault.read(path)["text"]
            history, changed = [], []
            for r in (c.get("replace") or [])[:10]:
                was, new = str(r.get("old") or "").strip("\n"), clean(str(r.get("new") or ""))
                front = FRONT.match(text)
                at = text.find(was, front.end() if front else 0) if was.strip() else -1
                # Exactly one match, on one line, or it isn't safe to change.
                if at < 0 or text.count(was) != 1 or "\n" in was or "\n" in new or not new or was == new or GONE in was:
                    continue
                text = text[:at] + new + text[at + len(was):]
                history.append(f"- {today}: was \"{' '.join(was.split()).strip('-*# ')}\"")
                changed.append({"old": was.strip(), "new": new.strip()})
            if add:
                text = add_under(text, str(c.get("heading") or ""), add)
            missing = [x for x in links if f"[[{x.lower()}" not in text.lower() and x.lower() != PurePosixPath(path).stem.lower()]
            if text != before and missing:
                text = add_under(text, "Related", "\n".join(f"- [[{x}]]" for x in missing)) if re.search(r"^#+\s+Related\s*$", text, re.M | re.I) \
                    else add_under(text, "", "## Related\n" + "\n".join(f"- [[{x}]]" for x in missing))
            if history:
                text = add_under(text, "History", "\n".join(history)) if re.search(r"^#+\s+History\s*$", text, re.M | re.I) \
                    else text.rstrip("\n") + "\n\n## History\n" + "\n".join(history) + "\n"
            if text == before:
                continue
            texts[path] = text
            changes = [x for x in changes if x.get("path") != path]
            changes.append({"kind": "update", "path": path, "version": scope["notes"][path]["version"], "text": text})
            left = str(c.get("leftover") or "")
            archived = ""
            if left in scope["notes"] and left != path and scope["notes"][left]["whole"] and add and left not in texts and not any(x.get("path") == left for x in changes):
                changes.append({"kind": "archive", "path": left, "version": scope["notes"][left]["version"]})
                archived = PurePosixPath(left).stem
            view.append({"title": PurePosixPath(path).stem, "folder": path.rpartition("/")[0],
                         "new": False, "adds": add, "changed": changed, "links": missing, "archived": archived})
        remembered, shown = learn.plan_memory(self.vault, answer.get("memory") or [])
        changes, view = changes + remembered, view + shown
        gone = {c["path"] for c in changes if c["kind"] == "archive"}
        changes = [c for c in changes if c["kind"] != "update" or c["path"] not in gone]
        return {"changes": changes, "view": view, "skipped": clean(str(answer.get("skipped") or ""))[:300]}

    def _folder(self, name: str, folders: list[str]) -> str:
        name = name.strip().strip("/")
        for f in folders:
            if f.lower() == name.lower():
                return f
        # A new folder: one plain level only.
        plain = re.fullmatch(r"[^\W_][\w &'-]{0,40}", name)
        return name if plain and not OFF_LIMITS.match(name) and not self.vault.local_by_rule(name) else ""

    # --- writing and Undo ---

    def apply(self, plan: dict, record: dict, verb: str = "Scribe filed") -> dict:
        """Write the plan. `record` becomes the filing that Undo works from."""
        f = {**record, "id": uuid.uuid4().hex, "time": now(), "steps": [], "view": plan["view"], "skipped": plan["skipped"], "undone": False, "seen": not plan["changes"]}
        if plan["changes"]:
            names = [f'"{v["title"]}"' for v in plan["view"]]
            where = {v["folder"] or "the top level" for v in plan["view"]}
            f["log"] = f"{verb} {', '.join(names)}" + (f" → {where.pop() or 'the top level'}" if len(where) == 1 and verb == "Scribe filed" else "")

            def keep(steps):
                f["steps"] = steps
                self.save(f)
            self.vault.apply(plan["changes"], keep)
            f["stamp"] = self.vault.log(f["log"])
        self.save(f)
        return f

    def undo(self, filing: str) -> dict:
        f = self.get(filing)
        if f["undone"] or not f["steps"]:
            raise ValueError("This was already undone.")
        self.vault.revert(f["steps"])
        f["undone"] = f["seen"] = True
        self.save(f)
        undone = f["log"].replace("Scribe filed", "Undid the Scribe's filing of", 1)
        self.vault.log(undone if undone != f["log"] else f"Undid: {f['log']}")
        return f

    def seen(self, filing: str) -> None:
        f = self.get(filing)
        f["seen"] = True
        self.save(f)

    def get(self, filing: str) -> dict:
        if filing not in self.all:
            raise ValueError("That filing is gone.")
        return self.all[filing]

    def save(self, f: dict) -> None:
        self.all[f["id"]] = f
        write_atomic(self.folder / f"{f['id']}.json", json.dumps(f, ensure_ascii=False).encode("utf-8"))
