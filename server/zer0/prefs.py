"""Settings. Most belong to ZER0; a few belong to the open vault. Nothing is saved unchecked."""
import json
import re
import threading
from pathlib import Path, PurePosixPath

from .files import read_json, write_atomic
from .voice import OLD_VOICES, VOICES

MODELS = ("haiku", "sonnet", "opus")
KEYS = {"palette": "Ctrl+K", "talk": "Ctrl+Shift+Space", "newchat": "Alt+N", "view": "Ctrl+G", "chat": "Ctrl+J",
        "layout": "Ctrl+L", "ingest": "Ctrl+Shift+I", "stop": "Esc", "settings": "Ctrl+,"}
PANELS = ("search", "view", "filters", "usage", "router", "agents", "activity")
SOURCES = ("obsidian", "folder", "tag", "off")
GRAPH = {"source": "obsidian", "colors": {}, "size": 100, "line": 22, "names": True}
ALERTS = {"pop": True, "sound": False, "needs": True, "fail": True, "usage": True, "done": True}

ZER0 = {
    "setup": False, "vault": "", "vaults": [],
    "mode": "ask", "model": None, "never": ["fable"], "limit_percent": 90, "limit_action": "warn", "agents_off": [], "agents_on": [], "learn": True, "merge_skills": False,
    "briefing_place": "", "briefing_time": "07:30",
    "keep_transcript": True, "layout": [[p, "L" if i < 4 else "R"] for i, p in enumerate(PANELS)], "view": "graph", "hidden": [], "pill": True, "speak_closed": True,
    "keys": KEYS, "reply": "text", "voice": "am_michael", "speed": 1.0, "alerts": ALERTS, "quiet": "",
}
VAULT = {"local_only": [], "graph": GRAPH}
OWN = {"setup", "vault", "vaults"}  # changed by ZER0 itself, never through the settings page


def one_of(*options):
    return lambda v: v if v in options and type(v) in {type(o) for o in options} else _bad()


def some_of(*options):
    return lambda v: [o for o in options if o in v] if isinstance(v, list) and all(isinstance(x, str) and x in options for x in v) else _bad()


def _bad(text: str = "ZER0 doesn't know that setting."):
    raise ValueError(text)


def _never(v):
    v = some_of(*MODELS, "fable")(v)
    if set(MODELS) <= set(v):
        _bad("Leave at least one model that ZER0 may pick.")
    return ["fable", *(m for m in v if m != "fable")]  # Fable can cost extra, so it always stays


def _layout(v):
    ok = isinstance(v, list) and all(isinstance(x, list) and len(x) == 2 and (x[0] in PANELS or (isinstance(x[0], str) and re.fullmatch(r"plugin:[a-z0-9][a-z0-9-]{0,30}", x[0]))) and x[1] in ("L", "R") for x in v)
    return v if ok and len({x[0] for x in v}) == len(v) else _bad()


def _keys(v):
    if not isinstance(v, dict) or any(k not in KEYS or not isinstance(c, str) or not 0 < len(c) <= 40 for k, c in v.items()):
        _bad()
    return {**KEYS, **v}


def _alerts(v):
    return {**ALERTS, **v} if isinstance(v, dict) and all(k in ALERTS and isinstance(x, bool) for k, x in v.items()) else _bad()


def _graph(v):
    if not isinstance(v, dict) or v.keys() - GRAPH.keys():
        _bad()
    g = {**GRAPH, **v}
    good = (g["source"] in SOURCES and isinstance(g["names"], bool) and isinstance(g["colors"], dict) and len(g["colors"]) <= 2000
            and all(isinstance(g[k], int) and lo <= g[k] <= hi for k, lo, hi in (("size", 60, 180), ("line", 0, 60)))
            and all(isinstance(k, str) and isinstance(c, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", c) for k, c in g["colors"].items()))
    return g if good else _bad()


def clean_rule(rule: str) -> str:
    """A note or folder inside the vault, written the way the vault writes paths."""
    parts = PurePosixPath(rule.strip().replace("\\", "/").strip("/")).parts
    if not parts or any(p in (".", "..") or ":" in p for p in parts):
        _bad("Pick a note or folder inside the vault.")
    return "/".join(parts)


def _rules(v):
    if not isinstance(v, list) or len(v) > 2000 or any(not isinstance(x, str) for x in v):
        _bad()
    return list(dict.fromkeys(clean_rule(x) for x in v))


def _agent_ids(v):
    if not isinstance(v, list) or len(v) > 100 or any(not isinstance(x, str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,40}", x) for x in v):
        _bad()
    return list(dict.fromkeys(v))


def _place(v):
    if not isinstance(v, str) or len(v) > 80 or any(ord(c) < 32 for c in v):
        _bad("Give a town or city.")
    return v.strip()


def _clock(v):
    if not isinstance(v, str) or not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", v):
        _bad("Give a time like 07:30.")
    return v


def _speed(v):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not 0.7 <= v <= 1.6:
        _bad("Pick a speed between 0.7 and 1.6.")
    return round(float(v), 2)


switch = one_of(True, False)
CHECK = {
    "mode": one_of("ask", "auto"), "model": one_of(None, *MODELS), "never": _never, "limit_percent": one_of(80, 90, 95),
    "limit_action": one_of("warn", "drop", "orchestrator", "ask"), "agents_off": _agent_ids, "agents_on": some_of("daily-briefing", "research-helper"),
    "learn": switch, "merge_skills": switch, "briefing_place": _place, "briefing_time": _clock, "keep_transcript": switch,
    "layout": _layout, "view": one_of("graph", "list"), "hidden": some_of("graph", "chat"), "pill": switch, "speak_closed": switch, "keys": _keys,
    "reply": one_of("auto", "voice", "text"), "speed": _speed, "voice": lambda v: one_of(*VOICES)(OLD_VOICES.get(v, v) if isinstance(v, str) else v), "alerts": _alerts, "quiet": one_of("", "22-7", "23-6"),
    "local_only": _rules, "graph": _graph,
}


class Prefs:
    def __init__(self, zer0: Path, vault: Path | None = None):
        """`zer0` is ZER0's data folder; `vault` is the part of it that belongs to the open vault."""
        self.files = {"zer0": zer0 / "settings.json", "vault": (vault or zer0) / "brain.json"}
        self._lock = threading.RLock()
        self._data = {k: self._read(f, d) for (k, f), d in zip(self.files.items(), (ZER0, VAULT))}

    @staticmethod
    def _read(file: Path, defaults: dict) -> dict:
        saved, out = read_json(file, {}), dict(defaults)
        for key, value in (saved if isinstance(saved, dict) else {}).items():
            if key in defaults:
                try:
                    out[key] = CHECK[key](value) if key in CHECK else value
                except (ValueError, TypeError):
                    if key == "local_only":  # never open private notes because of a typo
                        raise RuntimeError(f"The local-only list in {file} can't be read. Fix it, then start ZER0 again.") from None
        return out

    def get(self, key: str, _default=None):
        return self._data["zer0" if key in ZER0 else "vault"][key]

    def set(self, key: str, value) -> None:
        self.change({key: value}, own=True)

    def change(self, values: dict, own: bool = False) -> dict:
        """Check everything first, then save. Returns the checked values."""
        unknown = [k for k in values if k not in CHECK and not (own and k in OWN)]
        if unknown:
            _bad()
        try:
            good = {k: CHECK[k](v) if k in CHECK else v for k, v in values.items()}
        except TypeError:
            _bad()
        with self._lock:
            for part, defaults in (("zer0", ZER0), ("vault", VAULT)):
                if mine := {k: v for k, v in good.items() if k in defaults}:
                    new = {**self._data[part], **mine}
                    write_atomic(self.files[part], json.dumps(new, indent=2, ensure_ascii=False).encode())
                    self._data[part] = new
        return good

    def public(self) -> dict:
        return {k: v for part in self._data.values() for k, v in part.items() if k not in OWN}
