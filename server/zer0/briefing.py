"""The morning briefing: the date, the weather and what is waiting on you. No AI is needed."""
import json
import re
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path

from .files import read_json, write_atomic
from .librarian import redact
from .vault import Vault, system_file

TODO = re.compile(r"^\s*[-*] \[ \] +(.+?)\s*$", re.M)
SKY = {0: ("Clear", "sun"), 1: ("Mostly clear", "sun"), 2: ("Partly cloudy", "cloud"), 3: ("Cloudy", "cloud"), 45: ("Foggy", "fog"), 48: ("Foggy", "fog")}


def sky(code: int) -> tuple[str, str]:
    if code in SKY:
        return SKY[code]
    if code in (71, 73, 75, 77, 85, 86):
        return "Snow", "snow"
    if code >= 95:
        return "Thunderstorms", "rain"
    return ("Rain", "rain") if code >= 51 else ("Cloudy", "cloud")


def _get(url: str) -> dict:
    with urllib.request.urlopen(url, timeout=12) as r:
        return json.load(r)


def weather(place: str, get=_get) -> dict | None:
    """From open-meteo.com. Only the town name leaves this computer."""
    if not place.strip():
        return None
    try:
        found = get("https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&name=" + urllib.parse.quote(place.split(",")[0].strip()))["results"][0]
        data = get("https://api.open-meteo.com/v1/forecast?forecast_days=2&timezone=auto&current=temperature_2m,weather_code"
                   f"&hourly=temperature_2m,weather_code&latitude={found['latitude']:.2f}&longitude={found['longitude']:.2f}"
                   + ("&temperature_unit=fahrenheit" if found.get("country_code") == "US" else ""))
        now_hour = int(data["current"]["time"][11:13])
        hours = [{"hour": h % 24, "temp": round(data["hourly"]["temperature_2m"][h]), "sky": sky(data["hourly"]["weather_code"][h])[1]}
                 for h in range(now_hour, now_hour + 15, 3)]
        words, icon = sky(data["current"]["weather_code"])
        return {"place": found["name"], "temp": round(data["current"]["temperature_2m"]), "words": words, "sky": icon, "hours": hours}
    except (OSError, ValueError, KeyError, IndexError, TypeError):
        return None


def todos(vault: Vault, limit: int = 5) -> list[dict]:
    """Unticked boxes in the notes, newest notes first. Private notes are left out."""
    notes = sorted((n for n, local in vault.all() if not local and not system_file(n.path) and not n.path.lower().startswith("archive/")),
                   key=lambda n: (n.path.rsplit("/", 1)[-1].lower() != "open tasks.md", -n.updated))
    out = []
    for note in notes:
        for text in TODO.findall(note.text):
            out.append({"id": f"{note.path}:{text}"[:300], "name": redact(text)[0][:140], "from": note.path.rsplit("/", 1)[-1][:-3]})
            if len(out) >= limit:
                return out
    return out


class Briefing:
    def __init__(self, data: Path):
        self.file = data / "briefing.json"
        self.data: dict = read_json(self.file, {})

    def keep(self) -> None:
        write_atomic(self.file, json.dumps(self.data, ensure_ascii=False).encode("utf-8"))

    def due(self, at: str, now: datetime | None = None) -> bool:
        now = now or datetime.now()
        return now.weekday() < 5 and f"{now:%H:%M}" >= at and self.data.get("date") != f"{now:%Y-%m-%d}"

    def make(self, vault: Vault, place: str, waiting: list[dict], note: str = "") -> dict:
        today = f"{datetime.now():%Y-%m-%d}"
        ticked = self.data.get("ticked", []) if self.data.get("date") == today else []
        self.data = {"date": today, "made": datetime.now().strftime("%H:%M"), "weather": weather(place),
                     "tasks": [*waiting, *todos(vault)][:8], "note": note, "ticked": ticked}
        self.keep()
        return self.data

    def tick(self, task: str, done: bool) -> None:
        have = [t for t in self.data.get("ticked", []) if t != task]
        self.data["ticked"] = [*have, task] if done else have
        self.keep()

    def spoken(self) -> str:
        d, w = self.data, self.data.get("weather")
        parts = ["Good morning."]
        if w:
            parts.append(f"It's {w['temp']} degrees and {w['words'].lower()} in {w['place']}.")
        left = [t for t in d.get("tasks", []) if t["id"] not in d.get("ticked", [])]
        parts.append(f"{len(left)} thing{'s' * (len(left) != 1)} waiting on you." if left else "Nothing is waiting on you.")
        parts += [t["name"] + "." for t in left[:3]]
        if d.get("note"):
            parts.append(d["note"])
        return " ".join(parts)
