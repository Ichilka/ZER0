"""The helpers. Each one is a file in the vault's agents/ folder: its rules, and which AIs it may use."""
import json
import re
from pathlib import Path

from .prefs import Prefs
from .vault import FRONT, Vault

# id: (name, what it does, kind). "preset" ones are off until turned on; "waits" ones need something not built yet.
AGENTS = {
    "librarian": ("Librarian", "Finds the notes that matter and hands them to the AI with your question. Read-only.", "core"),
    "scribe": ("Scribe", "Files what finished chats taught as notes, by itself, with Undo. The only agent that writes.", "core"),
    "daily-briefing": ("Daily Briefing", "Each weekday morning: the weather and what is waiting on you.", "preset"),
    "research-helper": ("Research Helper", "Looks things up on the web when you ask, and links its sources.", "preset"),
    "inbox-helper": ("Inbox Helper", "Sorts your mail. Never sends without asking. Needs a mail connection (milestone 8).", "waits"),
}
PROVIDERS = re.compile(r"^providers:.*\n(?:[ \t]+.*\n|-.*\n)*", re.M)
ID = re.compile(r"[a-z0-9][a-z0-9-]{0,40}")


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:40]


class Agents:
    def __init__(self, vault: Vault, prefs: Prefs):
        self.vault, self.prefs = vault, prefs

    def custom(self) -> dict[str, tuple[str, str]]:
        """Agents the user made: any other file in agents/."""
        out = {}
        for note, local in self.vault.all():
            folder, _, file = note.path.partition("/")
            agent = file[:-3]
            if folder.lower() == "agents" and not local and "/" not in file and ID.fullmatch(agent) and agent not in AGENTS:
                out[agent] = (str(note.front.get("title") or agent.replace("-", " ").title()), str(note.front.get("description") or ""))
        return out

    def _known(self, agent: str) -> None:
        if agent not in AGENTS and agent not in self.custom():
            raise ValueError("There is no such agent.")

    def file(self, agent: str) -> str:
        self._known(agent)
        return f"agents/{agent}.md"

    @staticmethod
    def default(agent: str) -> str:
        path = Path(__file__).parent / "defaults" / f"{agent}.md"
        return path.read_text("utf-8") if path.exists() else ""

    def rules(self, agent: str) -> str:
        """The body of the agent's own file, or ZER0's version when there is none."""
        note = self.vault.note(f"agents/{agent}.md")
        own = FRONT.sub("", note.text, 1).strip() if note and not self.vault.is_local(note) else ""
        return own or self.default(agent)

    def changed_rules(self, agent: str) -> str:
        """What the user wrote, when it isn't ZER0's own text."""
        own = self.rules(agent)
        return "" if own.strip() == self.default(agent).strip() else own

    def on(self, agent: str) -> bool:
        kind = AGENTS.get(agent, ("", "", "custom"))[2]
        if kind == "waits":
            return False
        if kind == "preset":
            return agent in self.prefs.get("agents_on")
        return agent not in self.prefs.get("agents_off")

    def switch(self, agent: str, on: bool) -> dict:
        """The settings change that turns it on or off."""
        self._known(agent)
        kind = AGENTS.get(agent, ("", "", "custom"))[2]
        if kind == "waits" and on:
            raise ValueError("That agent needs a mail connection, which comes in milestone 8.")
        key, keep = ("agents_on", on) if kind == "preset" else ("agents_off", not on)
        have = [a for a in self.prefs.get(key) if a != agent]
        return {key: [*have, agent] if keep else have}

    def may_use(self, agent: str, provider: str) -> bool:
        note = self.vault.note(f"agents/{agent}.md")
        listed = note.front.get("providers") if note else None
        if listed is None:
            return True
        listed = listed if isinstance(listed, list) else str(listed).split(",")
        return provider.lower() in [str(p).strip().lower() for p in listed]

    def works(self, agent: str, provider: str) -> bool:
        return self.on(agent) and self.may_use(agent, provider)

    def create(self, agent: str) -> str:
        """Make sure the file is there. An existing one is never touched."""
        path = self.file(agent)
        if self.vault.note(path) is None:
            self.vault.create("agents", agent, f'---\nname: {agent}\ndescription: "{AGENTS[agent][1]}"\nproviders: [claude]\n---\n{self.default(agent)}')
        return path

    def add(self, name: str, about: str, rules: str) -> str:
        """A new agent in the user's own words."""
        agent, about = slug(name), " ".join(about.split())[:200]
        if not agent or not rules.strip():
            raise ValueError("Give the agent a name and say what it should do.")
        if agent in AGENTS or self.vault.note(f"agents/{agent}.md"):
            raise ValueError("There is already an agent with that name.")
        head = f"---\nname: {agent}\ntitle: {json.dumps(' '.join(name.split())[:60], ensure_ascii=False)}\ndescription: {json.dumps(about, ensure_ascii=False)}\nproviders: [claude]\n---\n"
        self.vault.create("agents", agent, head + rules.strip() + "\n")
        return agent

    def allow(self, agent: str, provider: str, yes: bool) -> None:
        path = self.create(agent) if agent in AGENTS else self.file(agent)
        note = self.vault.read(path)
        front = FRONT.match(note["text"])
        head = PROVIDERS.sub("", front[1]) if front else ""
        body = note["text"][front.end():] if front else note["text"]
        line = f"providers: [{provider.lower() if yes else ''}]\n"
        self.vault.save(path, f"---\n{head}{line}---\n{body}", note["version"])

    def list(self, provider: str) -> list[dict]:
        rows = {**AGENTS, **{a: (n, d, "custom") for a, (n, d) in self.custom().items()}}
        return [{"id": a, "name": name, "about": about, "kind": kind, "file": f"agents/{a}.md", "on": self.on(a), "allowed": self.may_use(a, provider)}
                for a, (name, about, kind) in rows.items()]
