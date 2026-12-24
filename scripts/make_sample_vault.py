"""Writes the made-up sample brain in sample-vault/. Same output every run."""
import json
import random
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "sample-vault"
GROUPS = {
    "Home Lab": (0x5B9CFF, ["Backup schedule", "Backup script 2023", "Backup script 2024", "Router setup", "Switch ports", "Media server", "Photo storage", "Power use", "Rack plan", "Spare parts", "Container list", "Monitoring", "Update routine", "Printer fix", "Wifi channels", "Door sensor", "Clock drift", "Disk health", "Cable labels", "Remote access"]),
    "Garden": (0x3ECF8E, ["Tomato plan", "Raised beds", "Compost", "Watering timer", "Seed list", "Frost dates", "Herb spiral", "Slug traps", "Soil test", "Pruning", "Rain barrel", "Greenhouse idea", "Pollinators", "Mulch", "Garlic", "Tool care", "Apple tree", "Shade map"]),
    "Projects": (0xA78BFA, ["Birdhouse", "Desk lamp", "Bike repair", "Standing desk", "Board game", "Photo book", "Shed roof", "Bookshelf", "Weather station", "Paint colours", "Cost sheet", "Timeline", "Wood order", "Sketches", "Lessons learned", "Tool list"]),
    "Personal": (0xF472B6, ["Reading list", "Gift ideas", "Yearly goals", "Morning routine", "Dentist questions", "Running log", "Piano practice", "Film night", "Birthday plan", "Moving checklist", "Sleep notes", "Stretching", "Letters", "Journal ideas"]),
    "Cooking": (0xF5A524, ["Sourdough", "Lentil soup", "Weekly plan", "Pizza dough", "Spice shelf", "Freezer list", "Pancakes", "Curry base", "Knife care", "Pickles", "Roast chicken", "Oat bars", "Tea notes", "Market prices", "Cast iron"]),
    "Learning": (0xFACC15, ["Spanish verbs", "Chess openings", "Astronomy", "Typing speed", "History podcast", "Statistics", "Drawing", "Maps", "Morse code", "Knots", "Bird calls", "Logic puzzles", "Origami", "Reading faster"]),
}
TEXT = {
    "Backup schedule": "The current backup runs at 13:00 every day and takes about 20 minutes.",
    "Backup script 2023": "Old nightly copy job. Replaced.",
    "Backup script 2024": "Second version. Replaced.",
    "Tomato plan": "Start seeds indoors in March. Move out after the last frost.",
}


def write(rel: str, text: str) -> None:
    path = ROOT / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, "utf-8", newline="\n")


def main() -> None:
    rnd = random.Random(7)
    names = list(GROUPS)
    for g, (_, titles) in GROUPS.items():
        others = rnd.sample([n for n in names if n != g], 2)
        write(f"{g}/{g}.md", f"# {g}\n\nStart here for everything about {g.lower()}.\n\nSee also " + " and ".join(f"[[{o}]]" for o in others) + ".\n")
        for i, t in enumerate(titles):
            links = [f"[[{g}]]"] + ([f"[[{rnd.choice(titles[:i])}]]"] if i > 1 and rnd.random() < 0.45 else [])
            front = "---\nlocal_only: true\n---\n" if t in ("Journal ideas", "Dentist questions") else ""
            write(f"{g}/{t}.md", f"{front}# {t}\n\n{TEXT.get(t, f'Made-up sample note about {t.lower()}.')}\n\n## Notes\n" + "".join(f"- {x}\n" for x in links))
    write(".obsidian/graph.json", json.dumps({"colorGroups": [{"query": f'path:"{g}"', "color": {"a": 1, "rgb": c}} for g, (c, _) in GROUPS.items()]}, indent=2) + "\n")


main()
