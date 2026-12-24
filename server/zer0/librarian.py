"""The Librarian: finds the notes a prompt needs. Read-only, plain code, no AI.

It hands over exact lines with their note's name, never a summary. Notes marked
local only are held back here, before anything can reach a provider."""
import math
import re
from collections import Counter
from datetime import datetime

from .vault import CODE, FRONT, Note, Vault, system_file

STOP = set("""a about after again all also am an and any are as at be because been before being but by can could did do
does doing done dont down each few for from get give go going got had has have having he her here him his how i if in
into is it its just know let like make me more most my need no not now of off ok okay on one only or other our out over
please put same she should show so some such tell than thank thanks that the their them then there these they thing
things this those through to too up us use very want was we were what whats when where which while who why will with would
yes you your zero note notes brain vault find look check last new use using did""".split())
HEADING = re.compile(r"^#{1,6}\s+(.+)$", re.M)
LABEL = r"(?:pass(?:word|wd|code|phrase)?|pwd|pin|secret|api[ _-]?key|access[ _-]?key|(?:access |auth |api |bearer )?token|client[ _-]?secret|recovery code)"
SECRETS = [
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(?:-----END [A-Z ]*PRIVATE KEY-----|\Z)", re.S),
    re.compile(r"\b(?:sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|xox[a-z]-[\w-]{10,}|AKIA[0-9A-Z]{16}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*)"),
    re.compile(r"(?<=://)[^\s/:@]+:[^\s/@]+(?=@)"),
]
LABELLED = re.compile(rf"(?im)^(.*?\b{LABEL}s?\b[\w ()*`\"']{{0,30}}?(?:[:=|]|\bis\b)[ \t*`|]*)([^\s*`|][^\n]*)$")
GONE = "[removed by ZER0: looks like a password]"


def redact(text: str) -> tuple[str, int]:
    """Take out what looks like a password or key. Best effort, not a guarantee."""
    count = 0
    for pattern in SECRETS:
        text, n = pattern.subn(GONE, text)
        count += n
    text, n = LABELLED.subn(lambda m: m[0] if GONE in m[2] else m[1] + GONE, text)
    return text, count + n


def stem(word: str) -> str:
    if len(word) > 4:
        if word.endswith("ies"):
            return word[:-3] + "y"
        if word.endswith(("oes", "ches", "shes", "xes", "sses")):
            return word[:-2]
    if len(word) > 3 and word.endswith("s") and not word.endswith("ss"):
        return word[:-1]
    return word


def words(text: str) -> list[str]:
    found = re.findall(r"[^\W_]+(?:['’][^\W_]+)?", text.lower())
    return [stem(w.replace("’", "'").removesuffix("'s").replace("'", "")) for w in found]


def keywords(text: str) -> list[str]:
    return [w for w in dict.fromkeys(words(text)) if w not in STOP and (len(w) > 1 or w.isdigit())]


class Librarian:
    def __init__(self, vault: Vault):
        self.vault = vault
        self._index: dict[str, tuple[Note, set[str], set[str], Counter]] = {}

    keywords = staticmethod(keywords)

    def _terms(self, note: Note):
        hit = self._index.get(note.path)
        if hit is None or hit[0] is not note:
            body = FRONT.sub("", note.text, 1)
            hit = (note, set(words(note.title)) | {w for t in note.tags for w in words(t)},
                   set(words(" ".join(HEADING.findall(CODE.sub(" ", body))) + " " + note.path)), Counter(words(body)))
            self._index[note.path] = hit
        return hit[1:]

    def find(self, prompt: str, task: bool = False, limit: int = 0, floor: float = 0.45) -> dict:
        """{"notes": [{path, title, updated, text, removed}], "held": [{path, title}]}"""
        want = keywords(prompt[:4000])[:40]
        all_notes = [(n, local) for n, local in self.vault.all() if not system_file(n.path) and n.path.lower() != "claude.md"]
        if not want or not all_notes:
            return {"notes": [], "held": []}
        terms = {n.path: self._terms(n) for n, _ in all_notes}
        for gone in self._index.keys() - terms.keys():
            del self._index[gone]
        seen = Counter(w for title, near, body in terms.values() for w in want if w in title or w in near or w in body)
        weight = {w: math.log(1 + len(all_notes) / seen[w]) for w in want if seen[w]}
        scored = []
        for note, local in all_notes:
            title, near, body = terms[note.path]
            hits = [w for w in weight if w in title or w in near or w in body]
            in_title = [w for w in hits if w in title]
            rare = [w for w in hits if seen[w] <= 3 and w in body]
            # A title match, a rare word, or most of the question's words. One common word is not enough.
            if not (in_title or rare or (len(hits) >= 2 and len(hits) * 2 >= len(want))):
                continue
            score = sum(weight[w] * (3 if w in title else 1.5 if w in near else 1) for w in hits)
            if in_title and len(in_title) == len(title - STOP):
                score *= 1.5  # the whole title was named
            if note.path.startswith("Archive/"):
                score *= 0.3
            scored.append((score, note, local))
        scored.sort(key=lambda s: (-s[0], s[1].path))
        limit = limit or (5 if task else 3)
        best = [s for s in scored if s[0] >= scored[0][0] * floor][:limit + 3]
        room = 2500 if task else 1200
        chosen = sorted((n for _, n, local in best if not local), key=lambda n: -n.updated)
        chosen = [n for n in chosen if n in [x[1] for x in best if not x[2]][:limit]]
        return {"notes": [self.excerpt(n, set(want), room) for n in chosen],
                "held": [{"path": n.path, "title": n.title} for _, n, local in best if local]}

    def excerpt(self, note: Note, want: set[str] | None, room: int) -> dict:
        """The exact lines that matter, with the heading above them."""
        body = FRONT.sub("", note.text, 1).strip("\n")
        body, removed = redact(body)
        if want is not None and len(body) > room:
            lines, keep, heading = body.split("\n"), set(), None
            for i, line in enumerate(lines):
                if HEADING.match(line):
                    heading = i
                if want & set(words(line)):
                    keep |= {i, min(i + 1, len(lines) - 1)} | ({heading} if heading is not None else set())
            picked, size, last = [], 0, -1
            for i in sorted(keep) or range(len(lines)):
                size += len(lines[i]) + 1
                if size > room:
                    break
                if last >= 0 and i > last + 1:
                    picked.append("…")
                picked.append(lines[i])
                last = i
            body = "\n".join(picked) or body[:room]
        elif len(body) > room:
            body = body[:room] + "\n…"
        return {"path": note.path, "title": note.title, "text": body, "removed": removed,
                "updated": datetime.fromtimestamp(note.updated).strftime("%Y-%m-%d")}

    def read(self, path: str) -> dict:
        for note, local in self.vault.all():
            if note.path == path and not local:
                return self.excerpt(note, None, 20_000)
        raise ValueError("No such note, or it is local only.")
