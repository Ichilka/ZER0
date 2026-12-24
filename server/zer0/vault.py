"""The brain: a folder of Markdown notes, shared with Obsidian."""
import base64
import hashlib
import json
import re
import threading
from collections import Counter
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

import yaml

from .files import write_atomic

PALETTE = ["#5b9cff", "#3ecf8e", "#a78bfa", "#f472b6", "#f5a524", "#facc15", "#22d3ee", "#fb7185", "#a3e635", "#c084fc"]
FRONT = re.compile(r"\A---[ \t]*\n(.*?)^---[ \t]*(?:\n|\Z)", re.S | re.M)
LINK = re.compile(r"!?\[\[([^\[\]|#^]+)(?:[#^][^\[\]|]*)?(?:\|[^\[\]]*)?\]\]")
TAG = re.compile(r"(?<![\w/#&])#([A-Za-z_][\w/-]*)")
CODE = re.compile(r"```.*?```|`[^`\n]*`", re.S)
LOG_LINE = re.compile(r"^- (\d{4}-\d\d-\d\d) (\d\d:\d\d) (.+)$")


class Conflict(Exception):
    """The note changed on disk since it was opened."""


@dataclass
class Note:
    path: str
    title: str
    text: str
    front: dict
    tags: set[str]
    targets: list[str]
    updated: float


def _front(text: str) -> dict:
    m = FRONT.match(text)
    if not m:
        return {}
    try:
        data = yaml.safe_load(m[1])
    except yaml.YAMLError:
        return {}
    return data if isinstance(data, dict) else {}


def _truthy(value) -> bool:
    return value is True or str(value).strip().lower() in ("true", "yes", "1")


def _marked_local(text: str, front: dict) -> bool:
    if _truthy(front.get("local_only")):
        return True
    # Broken properties must not silently open up a private note.
    m = FRONT.match(text)
    return bool(m and re.search(r"^local_only:\s*[\"']?(true|yes|1)\b", m[1], re.M | re.I))


def _matches(query: str, note: Note) -> bool:
    """The parts of Obsidian's search language used for colour groups."""
    def term(raw: str) -> bool:
        m = re.fullmatch(r'(?:(path|file|tag):)?\s*"?(.*?)"?', raw, re.I)
        kind, value = (m[1] or "").lower(), m[2].lower()
        if not value:
            return False
        if kind == "path":
            return value in note.path.lower()
        if kind == "file":
            return value in note.path.rsplit("/", 1)[-1].lower()
        if kind == "tag":
            value = value.lstrip("#")
            return any(t == value or t.startswith(value + "/") for t in note.tags)
        return value in note.path.lower() or value in note.text.lower()

    for option in re.split(r"\s+OR\s+", query):
        parts = re.findall(r'-?(?:\w+:\s*)?(?:"[^"]*"|\S+)', option)
        if parts and all(not term(p[1:]) if p.startswith("-") else term(p) for p in parts):
            return True
    return False


def _group_name(query: str) -> str:
    m = re.match(r'\s*(?:\w+:\s*)?(?:"([^"]*)"|(\S+))', query)
    value = ((m[1] or m[2] or "") if m else "").strip("/# ")
    return value.rsplit("/", 1)[-1] or query


def system_file(rel: str) -> bool:
    """ZER0's own files in the vault: not part of the graph, and not something to archive."""
    return rel.lower() in ("log.md", "orchestrator.md", "user.md", "memory.md") or rel.lower().startswith(("agents/", "skills/"))


def _hash(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class Vault:
    def __init__(self, root: Path, local_rules: list[str] | None = None):
        self.root = root.resolve()
        self.graph = {"source": "obsidian", "colors": {}}
        self.keep_local(local_rules or [])
        self._lock = threading.RLock()
        self._cache: dict[str, tuple[tuple[int, int], Note]] = {}
        self._brain: tuple[str, dict] | None = None

    def keep_local(self, rules: list[str]) -> None:
        self.local_rules = [r.strip("/").lower() for r in rules if r.strip("/")]

    def _here(self) -> None:
        if not self.root.is_dir():  # a drive that went away must not become a new, empty vault
            raise ValueError(f"Can't find your vault folder: {self.root}")

    # --- reading ---

    def _files(self) -> dict[str, tuple[int, int]]:
        self._here()
        found = {}
        for folder, dirs, files in self.root.walk():
            dirs[:] = [d for d in dirs if not d.startswith(".") and not (folder / d).is_symlink()]
            for name in files:
                path = folder / name
                if name.lower().endswith(".md") and not name.startswith(".") and not path.is_symlink():
                    try:
                        stat = path.stat()
                    except OSError:
                        continue
                    found[path.relative_to(self.root).as_posix()] = (stat.st_mtime_ns, stat.st_size)
        return found

    def notes(self) -> list[str]:
        return sorted(self._files())

    def _path(self, name: str) -> Path:
        path = (self.root / name).resolve()
        if not path.is_relative_to(self.root) or path.suffix.lower() != ".md" or not path.is_file():
            raise ValueError(f"No such note: {name}")
        if any(part.startswith(".") for part in path.relative_to(self.root).parts):
            raise ValueError(f"No such note: {name}")
        return path

    def _load(self) -> tuple[str, dict[str, Note]]:
        files = self._files()
        colours = self.root / ".obsidian" / "graph.json"
        stamp = colours.stat().st_mtime_ns if colours.exists() else 0
        revision = hashlib.sha256(repr((sorted(files.items()), stamp, self.local_rules, self.graph["source"], self.graph["colors"])).encode()).hexdigest()[:16]
        for gone in self._cache.keys() - files.keys():
            del self._cache[gone]
        for rel, key in files.items():
            if rel in self._cache and self._cache[rel][0] == key:
                continue
            try:
                text = (self.root / rel).read_bytes().decode("utf-8", "replace").replace("\r\n", "\n")
            except OSError:
                continue
            front = _front(text)
            body = CODE.sub(" ", FRONT.sub("", text, 1))
            tags = front.get("tags") or []
            tags = tags.split(",") if isinstance(tags, str) else tags if isinstance(tags, list) else []
            self._cache[rel] = (key, Note(
                path=rel, title=rel.rsplit("/", 1)[-1][:-3], text=text, front=front,
                tags={str(t).strip().lstrip("#").lower() for t in tags} | {t.lower() for t in TAG.findall(body)},
                # Properties hold links too, as in Obsidian.
                targets=[t.strip() for t in LINK.findall(CODE.sub(" ", text))], updated=key[0] / 1e9))
        return revision, {rel: self._cache[rel][1] for rel in sorted(files) if rel in self._cache}

    def all(self) -> list[tuple[Note, bool]]:
        """Every note, and whether it is local only."""
        with self._lock:
            return [(n, self.is_local(n)) for n in self._load()[1].values()]

    def note(self, name: str) -> Note | None:
        with self._lock:
            return self._load()[1].get(name)

    def relative(self, name: str) -> str:
        return self._path(name).relative_to(self.root).as_posix()

    def is_local(self, note: Note) -> bool:
        return _marked_local(note.text, note.front) or self.local_by_rule(note.path)

    def local_by_rule(self, rel: str) -> bool:
        rel = rel.lower()
        return any(rel in (r, r + ".md") or rel.startswith(r + "/") for r in self.local_rules)

    def _colour_groups(self) -> list[tuple[str, str]]:
        try:
            data = json.loads((self.root / ".obsidian" / "graph.json").read_text("utf-8"))
            return [(g["query"], f"#{int(g['color']['rgb']):06x}") for g in data.get("colorGroups", []) if g.get("query")]
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            return []

    def brain(self) -> dict:
        """Everything the graph and the list need. Note text is not included."""
        with self._lock:
            revision, notes = self._load()
            if self._brain and self._brain[0] == revision:
                return self._brain[1]
            log = notes.get("Log.md")  # has its own panel
            notes = {rel: n for rel, n in notes.items() if not system_file(rel)}
            order = list(notes)
            index = {rel: i for i, rel in enumerate(order)}
            by_path = {rel[:-3].lower(): rel for rel in order}
            by_name: dict[str, str] = {}
            for rel in sorted(order, key=lambda r: (r.count("/"), r)):
                by_name.setdefault(notes[rel].title.lower(), rel)
            edges = set()
            for rel, note in notes.items():
                for target in note.targets:
                    t = target.removesuffix(".md").strip("/").lower()
                    hit = by_path.get(t) or by_name.get(t.rsplit("/", 1)[-1])
                    if hit and hit != rel:
                        edges.add(tuple(sorted((index[rel], index[hit]))))
            degree = Counter(i for e in edges for i in e)

            source = self.graph["source"]
            rules, groups, member = self._colour_groups() if source == "obsidian" else [], {}, []
            common = Counter(t.split("/")[0] for n in notes.values() for t in n.tags) if source == "tag" else {}
            for rel, note in notes.items():
                name, colour = next(((_group_name(q), c) for q, c in rules if _matches(q, note)), (None, None))
                if source == "tag":
                    name = max((t.split("/")[0] for t in note.tags), key=lambda t: (common[t], t), default="No tag")
                if source == "off":
                    name, colour = "Every note", "#f2a7bb"
                if name is None:
                    name = rel.split("/")[0] if "/" in rel else "Notes"
                key = name.lower()
                g = groups.setdefault(key, {"id": key, "name": name, "color": colour, "count": 0})
                g["color"] = g["color"] or colour
                g["count"] += 1
                member.append(key)
            # Same order as the colour groups in Obsidian, then folders by name.
            rank = {_group_name(q).lower(): i for i, (q, _) in reversed(list(enumerate(rules)))}
            groups = dict(sorted(groups.items(), key=lambda kv: (rank.get(kv[0], len(rules)), kv[0])))
            free = [c for c in PALETTE if c not in {g["color"] for g in groups.values()}] or PALETTE
            for i, g in enumerate(x for x in groups.values() if not x["color"]):
                g["color"] = free[i % len(free)]
            for g in groups.values():
                g["color"] = self.graph["colors"].get(f"{source}|{g['id']}", g["color"])

            data = {
                "vault": self.root.name, "revision": revision, "groups": list(groups.values()),
                "notes": [{"path": rel, "title": n.title, "group": member[i], "links": degree[i],
                           "local": self.is_local(n), "updated": n.updated} for i, (rel, n) in enumerate(notes.items())],
                "links": sorted(edges), "activity": self._activity(log),
            }
            self._brain = (revision, data)
            return data

    @staticmethod
    def _activity(log: Note | None) -> list[dict]:
        lines = [m for line in (log.text.splitlines() if log else []) if (m := LOG_LINE.match(line))]
        return [{"date": m[1], "time": m[2], "text": m[3]} for m in reversed(lines[-30:])]

    def search(self, query: str) -> list[str]:
        """Notes that contain every word, in the title, path or text."""
        words = query.lower().split()
        if not words:
            return []
        with self._lock:
            _, notes = self._load()
            return [rel for rel, n in notes.items() if all(w in (rel + "\n" + n.text).lower() for w in words)]

    def read(self, name: str) -> dict:
        with self._lock:
            path = self._path(name)
            raw = path.read_bytes()
            text = raw.decode("utf-8", "replace").replace("\r\n", "\n")
            front, rel = _front(text), path.relative_to(self.root).as_posix()
            rule = self.local_by_rule(rel)
            return {"path": rel, "text": text, "version": hashlib.sha256(raw).hexdigest()[:16],
                    "filedBy": str(front.get("filed_by") or "You"), "updated": path.stat().st_mtime,
                    "local": rule or _marked_local(text, front), "localByRule": rule}

    # --- writing ---

    def _replace(self, path: Path, text: str, version: str) -> None:
        raw = path.read_bytes()
        if hashlib.sha256(raw).hexdigest()[:16] != version:
            raise Conflict
        try:
            raw.decode("utf-8")
        except UnicodeDecodeError:
            raise ValueError("This file isn't UTF-8 text, so ZER0 won't change it.") from None
        text = text.replace("\r\n", "\n")
        write_atomic(path, (text.replace("\n", "\r\n") if b"\r\n" in raw else text).encode("utf-8"))

    def save(self, name: str, text: str, version: str) -> dict:
        with self._lock:
            path = self._path(name)
            self._replace(path, text, version)
            rel = path.relative_to(self.root).as_posix()
            if rel != "Log.md":
                self.log(f'Saved "{path.stem}"')
            return self.read(rel)

    def set_local(self, name: str, on: bool, version: str) -> dict:
        with self._lock:
            note, path = self.read(name), self._path(name)
            if note["localByRule"] and not on:
                raise ValueError("This note is local only because of a folder rule.")
            text, line = note["text"], "local_only: true\n"
            if m := FRONT.match(text):
                body = re.sub(r"^local_only:.*\n", "", m[1], flags=re.M)
                front = body + (line if on else "")
                text = (f"---\n{front}---\n" if front.strip() else "") + text[m.end():]
            elif on:
                text = f"---\n{line}---\n{text}"
            self._replace(path, text, version)
            self.log(f'{"Marked local only" if on else "Local only removed"}: {path.stem}')
            return self.read(name)

    def log(self, message: str) -> str:
        """Add a line to Log.md. Returns its date and time."""
        path = self.root / "Log.md"
        self._here()
        with self._lock:
            old = path.read_bytes() if path.exists() else b"# Log\n\n"
            if old and not old.endswith(b"\n"):
                old += b"\n"
            stamp = f"{datetime.now():%Y-%m-%d %H:%M}"
            write_atomic(path, old + f"- {stamp} {' '.join(message.split())}\n".encode())
            return stamp

    def create(self, folder: str, title: str, text: str) -> str:
        """Add a note. Never overwrites: a taken name gets a number."""
        with self._lock:
            path = self._free(folder, title)
            write_atomic(path, text.encode("utf-8"))
            return path.relative_to(self.root).as_posix()

    def _free(self, folder: str, title: str, taken: set[Path] = frozenset()) -> Path:
        self._here()
        name = re.sub(r'[\\/:*?"<>|#^\[\]\x00-\x1f]', " ", title)
        name = " ".join(name.split()).strip(". ")[:80].strip(". ") or "Untitled"
        path, n = self.root / folder / f"{name}.md", 2
        while path.exists() or path in taken:
            path, n = path.with_name(f"{name} {n}.md"), n + 1
        if not path.resolve().is_relative_to(self.root):
            raise ValueError("That folder is outside the vault.")
        return path

    # --- filing: several changes as one, reversible ---

    def apply(self, changes: list[dict], keep) -> None:
        """Check everything, hand the Undo steps to `keep`, then write. All or nothing up to the first write."""
        with self._lock:
            steps, writes, taken = [], [], set()
            for c in changes:
                if c["kind"] == "create":
                    path = self._free(c["folder"], c["title"], taken)
                    taken.add(path)
                    data = c["text"].encode("utf-8")
                    steps.append({"kind": "create", "path": path.relative_to(self.root).as_posix(), "after": _hash(data), "data": base64.b64encode(data).decode()})
                    writes.append(lambda p=path, d=data: write_atomic(p, d))
                    continue
                path = self._path(c["path"])
                raw = path.read_bytes()
                if _hash(raw)[:16] != c["version"]:
                    raise Conflict(c["path"])
                if c["kind"] == "archive":
                    parent = Path("Archive") / path.relative_to(self.root).parent
                    target = self._free(parent.as_posix(), path.stem, taken)
                    taken.add(target)
                    steps.append({"kind": "archive", "path": c["path"], "to": target.relative_to(self.root).as_posix(), "after": _hash(raw)})
                    writes.append(lambda p=path, t=target: (t.parent.mkdir(parents=True, exist_ok=True), p.rename(t)))
                    continue
                try:
                    raw.decode("utf-8")
                except UnicodeDecodeError:
                    raise ValueError(f"{path.name} isn't UTF-8 text, so ZER0 won't change it.") from None
                data = (c["text"].replace("\n", "\r\n") if b"\r\n" in raw else c["text"]).encode("utf-8")
                steps.append({"kind": "update", "path": c["path"], "before": base64.b64encode(raw).decode(), "after": _hash(data)})
                writes.append(lambda p=path, d=data: write_atomic(p, d))
            keep(steps)
            for write in writes:
                write()

    def revert(self, steps: list[dict]) -> None:
        """Undo `apply`. Refuses if a note was edited since, so nobody's work is lost."""
        with self._lock:
            todo = []
            for s in reversed(steps):
                path = self.root / s["path"]
                here = _hash(path.read_bytes()) if path.is_file() else None
                changed = ValueError(f'"{path.stem}" was changed after it was filed, so ZER0 left everything as it is.')
                if s["kind"] == "update":
                    before = base64.b64decode(s["before"])
                    if here == _hash(before):
                        continue  # never written: ZER0 stopped halfway
                    if here != s["after"]:
                        raise changed
                    todo.append(lambda p=path, d=before: write_atomic(p, d))
                elif s["kind"] == "create":
                    if here is None:
                        continue
                    if here != s["after"]:
                        raise changed
                    todo.append(lambda p=path: self._drop(p))
                else:
                    to = self.root / s["to"]
                    if not to.is_file() and here == s["after"]:
                        continue
                    if here is not None or not to.is_file() or _hash(to.read_bytes()) != s["after"]:
                        raise changed
                    todo.append(lambda p=path, t=to: (p.parent.mkdir(parents=True, exist_ok=True), t.rename(p)))
            for do in todo:
                do()

    def _drop(self, path: Path) -> None:
        path.unlink()  # its text stays in the filing record
        if path.parent != self.root and not any(path.parent.iterdir()):
            path.parent.rmdir()

    def archive(self, names: list[str]) -> list[str]:
        """Move notes to Archive/. Never overwrites and never deletes."""
        with self._lock:
            sources = [self._path(n) for n in dict.fromkeys(names)]
            moved = []
            for src in sources:
                target = self.root / "Archive" / src.relative_to(self.root)
                n = 2
                while target.exists():
                    target = target.with_name(f"{src.stem} {n}.md")
                    n += 1
                target.parent.mkdir(parents=True, exist_ok=True)
                src.rename(target)
                moved.append(target.relative_to(self.root).as_posix())
            return moved
