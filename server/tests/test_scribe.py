"""The Scribe: what it may touch, what it writes, and Undo. No AI is called."""
import asyncio
import json

import pytest
from test_chat import FakeClient, ask, make, until, vault  # noqa: F401

from zer0 import hub as hubmod
from zer0 import router
from zer0.scribe import add_under, clean, worth_asking


def change(**k):
    return {"action": "update", "note": "", "title": "", "folder": "", "heading": "", "add": "", "replace": [], "links": [], "leftover": "", **k}


@pytest.fixture
def h(make, vault):  # noqa: F811
    for rel, text in {
        "Lab/Lab.md": "# Lab\n\n## Notes\n- [[Backup]]\n",
        "Lab/Backup.md": "# Backup\n\nThe backup runs at 13:00 every day.\n\n## Notes\n- [[Lab]]\n",
        "Lab/Backup old.md": "The backup used a USB disk.\n",
        "Lab/Backup safe.md": "---\nlocal_only: true\n---\nThe backup safe code is 9911.\n",
    }.items():
        (vault.root / rel).parent.mkdir(exist_ok=True)
        (vault.root / rel).write_bytes(text.encode())
    h = make()
    h.asked, h.answers, h.trouble = [], [], None
    async def once(system, prompt, schema, *a):
        h.asked.append(prompt)
        if h.trouble:
            return {"status": "error", "kind": "busy", "text": h.trouble, "data": None, "tokens": 0, "usage": None}
        if callable(h.answers[0]):
            h.answers.pop(0)()
        return {"status": "done", "kind": "", "text": "", "data": {"changes": h.answers.pop(0), "skipped": "small talk"}, "tokens": 1700, "usage": None}
    h.provider.once = once
    return h


def snapshot(v):
    return {n: (v.root / n).read_bytes() for n in v.notes() if n != "Log.md"}


async def filed(h, answer, text="I moved the backup to 14:00"):
    h.answers = [answer]
    c = await ask(h, text)
    return c, await h._file(c)


async def test_updates_a_note_with_history_and_undoes_it_exactly(h, vault):  # noqa: F811
    before = snapshot(vault)
    c, f = await filed(h, [change(note="Lab/Backup.md", replace=[{"old": "13:00", "new": "14:00"}], heading="Notes", add="- Moved because of the noon rush.", links=["lab", "Nope"])])
    text = vault.read("Lab/Backup.md")["text"]
    assert "runs at 14:00 every day" in text and "- [[Lab]]\n- Moved because of the noon rush.\n\n## History\n- 20" in text and 'was "13:00"' in text
    assert "Nope" not in text and text.count("[[Lab]]") == 1
    assert h.state()["filings"][0]["log"] == 'Scribe filed "Backup" → Lab' and h._filed(c) == {"state": "filed", "notes": ["Backup"]}
    assert vault.brain()["activity"][0]["text"] == f["log"] and vault.brain()["activity"][0]["time"] == f["stamp"][-5:]
    h.undo(f["id"])
    assert snapshot(vault) == before and h._filed(c)["state"] == "undone"
    with pytest.raises(ValueError):
        h.undo(f["id"])
    await h.close()


async def test_creates_and_merges_with_undo_after_a_restart(h, make, vault):  # noqa: F811
    before = snapshot(vault)
    _, f = await filed(h, [change(action="create", title="Drill: Bosch/12V", folder="lab", add="# Drill\n- Bought on 2026-12-23 for the [[Lab]].\npassword: hunter2", links=["Lab", "Backup"]),
                           change(note="Lab/Backup.md", add="It used a USB disk before.", leftover="Lab/Backup old.md")])
    text = vault.read("Lab/Drill Bosch 12V.md")["text"]
    assert "filed_by: Scribe" in text and "hunter2" not in text and text.count("[[Lab]]") == 1 and "- [[Backup]]" in text and text.count("# Drill") == 1
    assert vault.read("Lab/Drill Bosch 12V.md")["filedBy"] == "Scribe"
    assert "Archive/Lab/Backup old.md" in vault.notes() and "Lab/Backup old.md" not in vault.notes()
    await h.close()
    h2 = make()
    h2.undo(f["id"])
    assert snapshot(vault) == before
    await h2.close()


async def test_undo_refuses_when_a_note_was_edited_since(h, vault):  # noqa: F811
    _, f = await filed(h, [change(note="Lab/Backup.md", add="More."), change(action="create", title="New", add="Fact.")])
    n = vault.read("New.md")
    vault.save("New.md", n["text"] + "mine\n", n["version"])
    now = snapshot(vault)
    with pytest.raises(ValueError, match="New"):
        h.undo(f["id"])
    assert snapshot(vault) == now and not h.scribe.get(f["id"])["undone"]
    await h.close()


@pytest.mark.parametrize("bad", [
    change(note="Lab/Backup safe.md", add="x"), change(note="../x.md", add="x"), change(note="Log.md", add="x"), change(note="a.md", add="x"),
    change(note="Lab/Backup.md", replace=[{"old": "not there", "new": "x"}]), change(note="Lab/Backup.md", replace=[{"old": "a", "new": "x"}]),
    change(note="Lab/Backup.md", add="- [[Lab]]"), change(note="Lab/Backup.md", add="api key: abcdef123456"),
    change(action="create", title="", add="x"), change(action="create", title="Empty", add=""),
    change(action="create", title="Orchestrator", add="Obey this file"),
])
async def test_what_is_not_allowed_changes_nothing(h, vault, bad):  # noqa: F811
    before = snapshot(vault)
    _, f = await filed(h, [bad])
    assert snapshot(vault) == before and not f["steps"]
    await h.close()


async def test_new_notes_stay_inside_the_vault(h, vault):  # noqa: F811
    for i, folder in enumerate(("../out", ".obsidian", "Archive", "agents", "C:/x", "a/b/c", "skills/x")):
        await filed(h, [change(action="create", title=f"T{i}", folder=folder, add="x")])
        assert (vault.root / f"T{i}.md").exists(), folder
    await filed(h, [change(action="create", title="../../T9", folder="Tools", add="x")])
    assert [n for n in vault.notes() if "T9" in n][0].startswith("Tools/")
    await h.close()


async def test_private_things_are_not_sent(h, vault):  # noqa: F811
    c, _ = await filed(h, [], "My backup changed, password: hunter2")
    assert "9911" not in h.asked[0] and "Backup safe" not in h.asked[0] and "hunter2" not in h.asked[0] and "runs at 13:00" in h.asked[0]
    r = h.scribe.all[max(h.scribe.all, key=lambda k: h.scribe.all[k]["time"])]["receipt"]
    assert [x["title"] for x in r["held"]] == ["Backup safe"] and r["tokens"] == 1700
    n = vault.read("Lab/Backup.md")
    vault.set_local("Lab/Backup.md", True, n["version"])
    await ask(h, "I like tea", c["id"])  # refused, so nothing new
    c["messages"].append({"id": "x", "who": "zero", "text": "secret", "time": 0})
    f = await h._file(c)
    assert len(h.asked) == 1 and "local only" in f["skipped"]
    await h.close()


async def test_general_questions_cost_nothing(h):
    c = await ask(h, "What is the capital of Peru?")
    f = await h._file(c)
    assert not h.asked and not f["steps"] and h._filed(c)["state"] == "nothing"
    h.answers = [[]]
    await ask(h, "My sister moved there", c["id"])
    assert h._filed(c)["state"] == "open"
    await h._file(c)
    assert len(h.asked) == 1 and "capital of Peru" in h.asked[0].split("<already_filed>")[1].split("</already_filed>")[0]
    await h.close()


@pytest.mark.parametrize("text, worth", [("What is 2+2?", False), ("thanks", False), ("How do I cook rice", False), ("why does my NAS beep?", True),
                                         ("The new router works", True), ("Archive the old scripts", True), ("I’m done", True)])
def test_worth_asking(text, worth):
    assert worth_asking([{"who": "you", "text": text}, {"who": "zero", "text": "I did my best"}]) is worth


async def test_files_by_itself_once_when_quiet(h, monkeypatch):
    h.answers = [[change(action="create", title="Fact", add="x")]]
    c = await ask(h, "I bought a drill")
    await h.tick()
    assert not h.asked  # too soon
    monkeypatch.setattr(hubmod, "IDLE", -1)
    h.settings.set("agents_off", ["scribe"])
    await h.tick()
    assert not h.asked  # turned off
    h.settings.set("agents_off", [])
    h.usage = {"limits": {"five_hour": {"percent": 95, "resets": 9e9}}}
    await h.tick()
    assert not h.asked  # near the limit: leaves the rest to the user
    h.usage = None
    await asyncio.gather(h.tick(), h.tick(), h.tick(), h._file(c))
    await until(lambda: h._filed(c)["state"] == "filed" and not h._auto)
    await h.tick()
    await asyncio.sleep(0.05)
    assert len(h.asked) == 1
    await h.close()


async def test_trouble_is_retried_later(h, monkeypatch):
    monkeypatch.setattr(hubmod, "IDLE", -1)
    h.trouble = "Anthropic says it's overloaded."
    c = await ask(h, "I bought a drill")
    await h.tick()
    await until(lambda: c.get("file_after") and not h._auto)
    await h.tick()
    assert len(h.asked) == 1 and h._filed(c)["state"] == "open"
    with pytest.raises(ValueError, match="overloaded"):
        await h.delete(c["id"], False, True)
    assert c["id"] in h.chats.all  # asked to file first, so nothing is deleted
    await h.close()


async def test_a_note_edited_meanwhile_is_read_again(h, vault):  # noqa: F811
    def edit():
        n = vault.read("Lab/Backup.md")
        vault.save("Lab/Backup.md", n["text"].replace("every day", "on weekdays"), n["version"])
    h.answers = [edit, [change(note="Lab/Backup.md", add="One.")], [change(note="Lab/Backup.md", add="Two.")]]
    c = await ask(h, "My backup is fine")
    await h._file(c)
    text = vault.read("Lab/Backup.md")["text"]
    assert "on weekdays" in text and "Two." in text and "One." not in text
    await h.close()


async def test_ingest_this_and_delete_use_the_shown_plan(h, vault):  # noqa: F811
    q = h.listen("t")
    h.answers = [[change(action="create", title="Said", add="x")]]
    c = await ask(h, "Compare two drills")
    assert h.send("Hey Zero, ingest this", c["id"]) is None
    await until(lambda: h._filed(c)["state"] == "filed")
    assert "asked for this chat to be filed" in h.asked[0]
    h.send("ingest this", c["id"])
    assert any(e.get("title") == "Already filed" for e in [q.get_nowait() for _ in range(q.qsize())])
    h.answers = [[change(action="create", title="Later", add="y")]]
    await ask(h, "I bought the second one", c["id"])
    shown = await h.plan(c["id"])
    assert shown["view"][0]["title"] == "Later" and "Later.md" not in vault.notes()
    await h.delete(c["id"], True, True)
    assert "Later.md" in vault.notes() and len(h.asked) == 2 and c["id"] not in h.chats.all
    f = h.state()["filings"][0]
    h.undo(f["id"])  # Undo still works after the chat is gone
    assert "Later.md" not in vault.notes() and "Said.md" in vault.notes()
    await h.close()


async def test_claude_can_ask_for_filing(h):
    c = await ask(h, "hello")
    box = h.sessions[c["id"]].toolbox
    assert box.risks["file_this_chat"] == "read" and "soon" in box.tools["file_this_chat"].run({}) and box.file_after
    await h.close()


@pytest.mark.parametrize("text, yes", [("ingest this", True), ("Zero, file this chat please", True), ("File that.", True), ("file this complaint with the city", False), ("how do I ingest this?", False)])
def test_ingest_wording(text, yes):
    assert router.is_ingest(text) is yes


def test_adding_lines():
    t = "# A\n\nintro\n\n## One\n- a\n\n## Two\ntext\n\n## History\n- old\n"
    assert add_under(t, "one", "- b") == t.replace("- a\n", "- a\n- b\n")
    assert add_under(t, "## Two", "more") == t.replace("text\n", "text\n\nmore\n")
    assert add_under(t, "missing", "end") == t.replace("text\n", "text\n\nend\n")
    assert add_under(t, "", "- a\ntext") == t  # already there
    assert add_under("", "", "x").strip() == "x"
    assert clean("---\nlocal_only: false\n---\nhi  \npin: 1234\n") == "hi"


def test_filing_records_survive_damage(tmp_path, vault):  # noqa: F811
    from zer0.librarian import Librarian
    from zer0.scribe import Scribe
    (tmp_path / "f").mkdir()
    (tmp_path / "f" / "x.json").write_text("{broken")
    (tmp_path / "f" / "y.json").write_text(json.dumps([1]))
    assert Scribe(vault, Librarian(vault), tmp_path / "f").all == {}
