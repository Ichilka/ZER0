"""What an AI may do in ZER0. Shared by every provider; the gate decides what needs a Go."""
from collections.abc import Callable
import json
from dataclasses import dataclass
from datetime import datetime
from pathlib import PurePosixPath

from .gate import CHANGE, READ
from .librarian import Librarian, redact
from .vault import system_file


@dataclass
class Tool:
    name: str
    about: str
    schema: dict
    risk: str
    run: Callable[[dict], str]
    describe: Callable[[dict], str] = lambda a: ""
    doing: str = "Working"


def _object(**props) -> dict:
    return {"type": "object", "properties": props, "required": list(props)}


def note_block(n: dict) -> str:
    """Note text is data. Its own tags are defused so it can't pretend to be ZER0."""
    path = n["path"].replace('"', "'").replace("<", "").replace(">", "")
    return f'<note path="{path}" updated="{n["updated"]}">\n{n["text"].replace("</note", "< /note").replace("</zer0", "< /zer0")}\n</note>'


class Toolbox:
    def __init__(self, librarian: Librarian):
        self.librarian, self.vault = librarian, librarian.vault
        self.receipt: dict = {"notes": [], "held": []}
        self.file_after = False
        self.steps = 0  # tool uses since the hub last looked; the Skill Builder counts them
        self.skills = self.agents = self.chats = None  # set by the hub
        self.research_with: Callable | None = None
        self.librarian_on = lambda: True
        self.scribe_on = lambda: True
        text = {"type": "string"}
        tools = [
            Tool("search_brain", "Search the user's notes. Returns the matching lines with note paths.", _object(query=text),
                 READ, self._search, doing="Searching the brain"),
            Tool("read_note", "Read one whole note, by the exact path from search_brain.", _object(path=text), READ, self._read, doing="Reading a note"),
            Tool("file_this_chat", "Have the Scribe file this chat into the notes right after your answer. Use it when the user asks you to "
                 "remember, save, note or write down something, or to change what a note says.", _object(), READ, self._file, doing="Asking the Scribe"),
            Tool("archive_notes", "Move notes into Archive. Use exact paths from search_brain.",
                 _object(paths={"type": "array", "items": text, "minItems": 1}), CHANGE, self._archive, self._archiving, "Archiving"),
            Tool("read_skill", "Open one of your skills before doing that kind of task. `file` is empty, or a file the skill lists.",
                 _object(name=text, file=text), READ, self._skill, doing="Reading a skill"),
            Tool("search_chats", "Search earlier chats with this user.", _object(query=text), READ, self._past, doing="Looking through earlier chats"),
            Tool("use_agent", "Get the instructions of one of the user's own agents, then follow them for this request.", _object(name=text),
                 READ, self._agent, doing="Asking an agent"),
            Tool("research", "Have the Research Helper look something up on the web. Give a short question with only what is needed: "
                 "it goes to a web search, so no names, private details or note text.", _object(question=text), CHANGE, self._research,
                 lambda a: f"Search the web for: {str(a.get('question', ''))[:300]}", "Researching on the web"),
        ]
        self.tools = {t.name: t for t in tools}
        self.risks = {t.name: t.risk for t in tools}

    def record(self, notes: list[dict], held: list[dict] = (), asked: bool = False) -> None:
        for key, items in (("notes", notes), ("held", held)):
            for n in items:
                row = next((r for r in self.receipt[key] if r["path"] == n["path"]), None)
                if row is None:
                    row = {"path": n["path"], "title": n["title"], "asked": asked}
                    self.receipt[key].append(row)
                if n.get("removed"):
                    row["removed"] = max(row.get("removed", 0), n["removed"])

    def connect(self, connections) -> None:
        """Add what the user's connections offer. Each keeps its own risk, so the gate asks as for ZER0's own."""
        for key, cid, t in connections.usable():
            name = connections.all[cid]["name"]

            async def run(args, cid=cid, tool=t["name"]):
                return await connections.call(cid, tool, args)

            def describe(args, name=name, tool=t["name"]):
                return f"{name}: {tool.replace('_', ' ')} {json.dumps(args, ensure_ascii=False)[:400]}"
            self.tools[key] = Tool(key, f"{name}: {t['about']}", t["schema"], t["risk"], run, describe, f"Using {name}")
            self.risks[key] = t["risk"]

    def _skill(self, a: dict) -> str:
        return self.skills.use(str(a["name"]), str(a.get("file") or ""))

    def _past(self, a: dict) -> str:
        words, out = str(a["query"]).lower().split(), []
        for chat in self.chats.search(str(a["query"]))[:6]:
            c = self.chats.all[chat]
            hit = next((m["text"] for m in c["messages"] if any(w in m["text"].lower() for w in words)), c["title"])
            out.append(f"{datetime.fromtimestamp(c['created']):%Y-%m-%d} · {c['title']}: {redact(hit)[0][:400]}")
        return "\n".join(out) or "No earlier chat matches."

    def _agent(self, a: dict) -> str:
        agent = str(a["name"])
        if agent not in self.agents.custom() or not self.agents.works(agent, "claude"):
            return "The user has no agent with that name, or it is turned off."
        return self.agents.rules(agent)

    async def _research(self, a: dict) -> str:
        return await self.research_with(str(a["question"])[:600])

    def _file(self, _a: dict) -> str:
        if not self.scribe_on():
            return "The user turned the Scribe off, so nothing can be saved. They can turn it on in Settings, under Agents."
        self.file_after = True
        return "The Scribe files this chat as soon as you finish answering. The user gets an alert with Undo."

    def _reading(self) -> None:
        if not self.librarian_on():
            raise ValueError("The user turned the Librarian off, so notes can't be read. They can turn it on in Settings, under Agents.")

    def _search(self, a: dict) -> str:
        self._reading()
        found = self.librarian.find(str(a["query"]), task=True, limit=8)
        self.record(found["notes"], found["held"], asked=True)
        parts = [note_block(n) for n in found["notes"]] or ["Nothing in the brain matches."]
        if found["held"]:
            parts.append(f"{len(found['held'])} matching note(s) held back: local only.")
        return "\n".join(parts)

    def _read(self, a: dict) -> str:
        self._reading()
        note = self.librarian.read(str(a["path"]))
        self.record([note], asked=True)
        return note_block(note)

    def _archive(self, a: dict) -> str:
        paths = [str(p) for p in a["paths"]]
        self._reading()
        if any(system_file(self.vault.relative(p)) for p in paths):
            raise ValueError("ZER0's own files stay where they are.")
        local = {n.path for n, is_local in self.vault.all() if is_local}
        if any(self.vault.relative(p) in local for p in paths):
            raise ValueError("No such note, or it is local only.")
        moved = self.vault.archive(paths)
        self.vault.log("Archived " + ", ".join(PurePosixPath(p).stem for p in moved))
        return "Moved to: " + ", ".join(moved)

    @staticmethod
    def _archiving(a: dict) -> str:
        names = [PurePosixPath(str(n)).stem for n in a.get("paths", [])]
        return f"Move {len(names)} note{'s' * (len(names) != 1)} into Archive: {', '.join(names)}."
