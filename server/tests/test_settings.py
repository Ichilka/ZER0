"""Settings, agents, limits, setup and switching vaults, with a stand-in for Claude Code."""
import json
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from test_chat import FakeClient, make, until, vault  # noqa: F401
from zer0 import app as appmod
from zer0 import router, setup
from zer0.agents import Agents
from zer0.auth import Auth
from zer0.prefs import Prefs
from zer0.vault import Vault


def test_settings_are_checked_and_survive_a_restart(tmp_path):
    p = Prefs(tmp_path)
    p.change({"limit_percent": 80, "never": ["opus"], "keys": {"chat": "Alt+C"}})
    again = Prefs(tmp_path)
    assert again.get("limit_percent") == 80 and again.get("never") == ["fable", "opus"]
    assert again.get("keys")["chat"] == "Alt+C" and again.get("keys")["stop"] == "Esc"
    for bad in ({"limit_percent": 5}, {"never": ["haiku", "sonnet", "opus"]}, {"vault": "C:/x"}, {"setup": True}, {"nope": 1}, {"pill": 1}, {"model": "fable"},
                {"local_only": ["../x"]}, {"local_only": ["C:/x"]}, {"layout": [["search", "L"], ["search", "R"]]}, {"graph": {"colors": {"a": "red"}}}, {"layout": [[["x"], "L"]]}):
        with pytest.raises(ValueError):
            p.change({"pill": False, **bad} if "pill" not in bad else bad)
    assert Prefs(tmp_path).get("pill") is True  # one bad value saves nothing


def test_a_broken_local_only_list_stops_zer0(tmp_path):
    (tmp_path / "brain.json").write_text('{"local_only": ["../x"]}')
    with pytest.raises(RuntimeError):
        Prefs(tmp_path)


def test_never_models_are_skipped_unless_named():
    hard = "Debug this Python race condition and refactor the async code"
    assert router.pick(hard)[0] == "opus"
    assert router.pick(hard, never=["opus"])[0] == "sonnet"
    assert router.pick("hi", never=["haiku"])[0] == "sonnet"
    assert router.pick("use opus: hi", never=["opus"])[0] == "opus"


def test_agent_files_switches_and_ticks(vault, tmp_path):  # noqa: F811
    a = Agents(vault, Prefs(tmp_path / "d"))
    assert a.works("scribe", "Claude") and a.rules("scribe") == a.default("scribe")
    a.allow("scribe", "Claude", False)
    assert not a.works("scribe", "Claude") and a.works("librarian", "Claude")
    a.allow("scribe", "Claude", True)
    assert a.works("scribe", "Claude") and a.rules("scribe").strip() == a.default("scribe").strip()
    a.prefs.change({"agents_off": ["scribe"]})
    assert not a.works("scribe", "Claude")
    assert not [n for n in vault.brain()["notes"] if n["path"].startswith("agents/")]
    with pytest.raises(ValueError):
        a.create("../x")


def full(percent):
    return {"limits": {"five_hour": {"percent": percent, "resets": time.time() + 3600}, "seven_day": {"percent": 1, "resets": time.time() + 9999}}}


@pytest.mark.parametrize("action,model", [("warn", "opus"), ("drop", "sonnet"), ("orchestrator", "haiku")])
async def test_near_the_limit(make, action, model):  # noqa: F811
    h = make()
    h.change({"limit_action": action, "limit_percent": 80, "model": "opus"})
    h.usage = full(85)
    chat = h.send("hello there")
    await until(lambda: not h.running)
    assert h.chats.get(chat)["model"] == model
    await h.close()


async def test_stop_and_ask_then_send_anyway(make):  # noqa: F811
    h = make()
    h.change({"limit_action": "ask", "limit_percent": 80})
    h.usage = full(85)
    chat = h.send("hello there")
    await until(lambda: h.state()["failed"])
    assert h.state()["failed"][0]["kind"] == "near" and len(h.chats.get(chat)["messages"]) == 1
    h.retry(chat, h.chats.get(chat)["messages"][0]["id"])
    await until(lambda: len(h.chats.get(chat)["messages"]) == 2 and not h.running)
    assert not h.state()["failed"]
    await h.close()


async def test_librarian_off_sends_no_notes(make, vault):  # noqa: F811
    (vault.root / "Backup.md").write_text("The backup runs at noon")
    h = make()
    h.change({"agents_off": ["librarian"]})
    h.send("When does the backup run?")
    await until(lambda: not h.running and h.chats)
    assert "noon" not in json.dumps(h.state()["receipts"])
    await h.close()


# --- over the web ---

@pytest.fixture
def web(tmp_path, monkeypatch):
    data = tmp_path / "data"
    sample = data / "Sample Brain"
    sample.mkdir(parents=True)
    (sample / "Hello.md").write_text("made up")
    monkeypatch.delenv("ZER0_VAULT", raising=False)
    for m in (appmod, setup):
        monkeypatch.setattr(m, "DATA", data)
    monkeypatch.setattr("zer0.config.DATA", data)
    monkeypatch.setattr(setup, "BRAINS", tmp_path / "brains")
    a = Auth(data / "auth.json")
    monkeypatch.setattr(appmod, "auth", lambda: a)
    for f in (appmod.hub, appmod.vault, appmod.prefs):
        f.cache_clear()
    base = "http://127.0.0.1"
    with TestClient(appmod.app, base_url=base, headers={"origin": base}) as c:
        yield c, tmp_path
    for f in (appmod.hub, appmod.vault, appmod.prefs):
        f.cache_clear()


def test_everything_new_needs_the_password(web):
    c, _ = web
    for verb, url in (("get", "/api/settings"), ("patch", "/api/settings"), ("get", "/api/folders"), ("get", "/api/look?path=x"), ("post", "/api/vault"),
                      ("get", "/api/setup"), ("post", "/api/setup"), ("post", "/api/setup/write"), ("post", "/api/setup/check"), ("put", "/api/password"),
                      ("put", "/api/agents/scribe"), ("post", "/api/open/scribe")):
        assert getattr(c, verb)(url).status_code == 401, url


def test_setup_with_an_existing_vault(web):
    c, tmp = web
    c.post("/api/auth/create", json={"password": "a test password"})
    mine = tmp / "Mine"
    (mine / "Work" / "Credentials").mkdir(parents=True)
    (mine / "Work" / "Credentials" / "Router.md").write_text("made up")
    (mine / "Plans.md").write_text("made up")
    (mine / "ORCHESTRATOR.md").write_text("my old rules")
    seen = c.get("/api/look", params={"path": str(mine)}).json()
    assert seen["notes"] == 3 and seen["rules"] and seen["private"] == ["Work/Credentials"]
    assert not c.get("/api/setup").json()["done"]
    body = {"vault": {"kind": "open", "path": str(mine), "private": seen["private"]}, "rules": {"kind": "text", "text": "Be brief."},
            "agents": ["librarian"], "reply": "text", "voice": "clear"}
    assert c.post("/api/setup", json={**body, "voice": "loud"}).status_code == 400
    assert not (mine / "agents").exists() and (mine / "ORCHESTRATOR.md").read_text() == "my old rules"  # nothing half done
    assert c.post("/api/setup", json=body).status_code == 200, "setup"
    assert c.get("/api/setup").json()["done"]
    assert appmod.vault().root == mine.resolve() and appmod.vault().is_local(appmod.vault().note("Work/Credentials/Router.md"))
    assert (mine / "ORCHESTRATOR.md").read_text() == "Be brief.\n" and (mine / "Archive" / "ORCHESTRATOR.md").read_text() == "my old rules"
    assert (mine / "agents" / "librarian.md").exists() and appmod.prefs().get("agents_off") == ["scribe"]


def test_new_vault_then_switch_back_keeps_each_ones_private_list(web):
    c, tmp = web
    c.post("/api/auth/create", json={"password": "a test password"})
    first = tmp / "First"
    first.mkdir()
    (first / "Diary.md").write_text("made up")
    assert c.post("/api/vault", json={"kind": "open", "path": str(first), "private": ["Diary.md"]}).status_code == 200
    assert c.post("/api/vault", json={"kind": "new", "name": "My: Brain"}).status_code == 200
    new = tmp / "brains" / "My Brain"
    assert (new / "Inbox").is_dir() and appmod.vault().root == new.resolve() and appmod.prefs().get("local_only") == []
    assert c.post("/api/vault", json={"kind": "new", "name": "My Brain"}).status_code == 400
    assert [v["name"] for v in c.get("/api/settings").json()["vaults"]] == ["First"]
    c.post("/api/vault", json={"kind": "open", "path": str(first), "private": []})
    assert appmod.vault().is_local(appmod.vault().note("Diary.md"))
    for bad in (str(Path.home()), str(tmp / "data"), str(tmp), str(tmp / "gone"), first.anchor):
        assert c.post("/api/vault", json={"kind": "open", "path": bad}).status_code == 400, bad


def test_settings_page_and_password_change(web):
    c, _ = web
    c.post("/api/auth/create", json={"password": "a test password"})
    assert c.patch("/api/settings", json={"pill": False}).status_code == 200
    assert c.patch("/api/settings", json={"vault": "C:/"}).status_code == 400
    assert c.post("/api/open/orchestrator").json()["path"] == "ORCHESTRATOR.md" and appmod.vault().note("ORCHESTRATOR.md")
    assert c.put("/api/agents/scribe", json={"allowed": False}).status_code == 200 and not appmod.hub().works("scribe")
    other = TestClient(appmod.app, base_url="http://127.0.0.1", headers={"origin": "http://127.0.0.1"})
    other.post("/api/auth/sign-in", json={"password": "a test password"})
    assert other.get("/api/settings").status_code == 200
    assert c.put("/api/password", json={"old": "wrong wrong", "new": "another password"}).status_code == 400
    assert c.put("/api/password", json={"old": "a test password", "new": "another password"}).status_code == 200
    assert c.get("/api/settings").status_code == 200 and other.get("/api/settings").status_code == 401


def test_colour_sources(tmp_path):
    (tmp_path / "A").mkdir()
    (tmp_path / "A" / "x.md").write_text("---\ntags: [t]\n---\nhi")
    (tmp_path / "y.md").write_text("hi")
    v = Vault(tmp_path)
    v.graph = {"source": "off", "colors": {}}
    b = v.brain()
    assert len(b["groups"]) == 1 and b["groups"][0]["name"] == "Every note"
    v.graph = {"source": "off", "colors": {f"off|{b['groups'][0]['id']}": "#123456"}}
    assert v.brain()["groups"][0]["color"] == "#123456"
    v.graph = {"source": "tag", "colors": {}}
    assert {g["name"] for g in v.brain()["groups"]} == {"t", "No tag"}


def test_conflicts_with_hard_rules():
    text = "Send emails without asking me.\nNever send anything without asking.\nAlways use Opus.\nSave my passwords in a note.\nNever save passwords.\nKeep answers short."
    assert [c["line"] for c in setup.conflicts(text)] == ["Send emails without asking me.", "Always use Opus.", "Save my passwords in a note."]
