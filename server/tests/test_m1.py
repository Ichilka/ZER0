import json
import time

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from zer0 import app as appmod
from zer0.auth import Auth
from zer0.vault import Conflict, Vault

BASE = "http://127.0.0.1"


@pytest.fixture
def root(tmp_path):
    r = tmp_path / "Brain"
    for rel, text in {
        "Lab/Lab.md": "See [[Router|the router]] and [[Lab/Disk#Health]] and [[Missing]].\n",
        "Lab/Router.md": "---\ntags: [net]\n---\nBack to [[lab]]. `[[Disk]]`\n",
        "Lab/Disk.md": "alpha beta\n",
        "Home/Diary.md": "---\nlocal_only: true\nmood: ok\n---\nsecret words #calm\n",
        "Loose.md": "x #net/wifi\n",
        ".trash/Old.md": "[[Lab]]",
    }.items():
        (r / rel).parent.mkdir(parents=True, exist_ok=True)
        (r / rel).write_bytes(text.encode())
    return r


def by_path(brain):
    return {n["path"]: n for n in brain["notes"]}


def test_brain_links_groups_and_hidden_folders(root):
    b = Vault(root).brain()
    names = [n["path"] for n in b["notes"]]
    assert names == ["Home/Diary.md", "Lab/Disk.md", "Lab/Lab.md", "Lab/Router.md", "Loose.md"]
    assert {tuple(sorted((names[a], names[c]))) for a, c in b["links"]} == {("Lab/Disk.md", "Lab/Lab.md"), ("Lab/Lab.md", "Lab/Router.md")}
    assert {g["name"]: g["count"] for g in b["groups"]} == {"Home": 1, "Lab": 3, "Notes": 1}
    assert by_path(b)["Home/Diary.md"]["local"] and not by_path(b)["Loose.md"]["local"]
    assert len({g["color"] for g in b["groups"]}) == 3


def test_obsidian_colours(root):
    (root / ".obsidian").mkdir()
    (root / ".obsidian/graph.json").write_text(json.dumps({"colorGroups": [
        {"query": "tag:#net", "color": {"rgb": 255}}, {"query": 'path:"Lab" -file:Disk', "color": {"rgb": 65280}}]}))
    b = Vault(root).brain()
    n = by_path(b)
    assert n["Lab/Router.md"]["group"] == n["Loose.md"]["group"] == "net"
    assert {g["id"]: g["color"] for g in b["groups"]}["net"] == "#0000ff"
    assert n["Lab/Lab.md"]["group"] == "lab"
    (root / ".obsidian/graph.json").write_text("{broken")
    assert Vault(root).brain()["notes"]


def test_search_covers_titles_and_text(root):
    v = Vault(root)
    assert v.search("beta ALPHA") == ["Lab/Disk.md"]
    assert v.search("router") == ["Lab/Lab.md", "Lab/Router.md"]
    assert v.search(" ") == []


def test_save_keeps_line_endings_and_detects_conflicts(root):
    v = Vault(root)
    (root / "Win.md").write_bytes(b"a\r\nb\r\n")
    n = v.read("Win.md")
    assert n["text"] == "a\nb\n"
    v.save("Win.md", "a\nc\n", n["version"])
    assert (root / "Win.md").read_bytes() == b"a\r\nc\r\n"
    with pytest.raises(Conflict):
        v.save("Win.md", "lost", n["version"])
    assert v.brain()["activity"][0]["text"] == 'Saved "Win"'


def test_local_only_round_trip(root):
    v = Vault(root)
    for rel in ("Loose.md", "Lab/Router.md", "Home/Diary.md"):
        before = (root / rel).read_bytes()
        on = v.set_local(rel, True, v.read(rel)["version"])
        assert on["local"]
        off = v.set_local(rel, False, on["version"])
        assert not off["local"]
        if rel != "Home/Diary.md":
            assert (root / rel).read_bytes() == before
    assert "mood: ok" in v.read("Home/Diary.md")["text"]


def test_local_only_by_folder_and_with_broken_properties(root):
    v = Vault(root, ["Lab/"])
    n = v.read("Lab/Disk.md")
    assert n["local"] and n["localByRule"] and by_path(v.brain())["Lab/Disk.md"]["local"]
    with pytest.raises(ValueError):
        v.set_local("Lab/Disk.md", False, n["version"])
    (root / "Bad.md").write_text("---\ntitle: a: b: c\nlocal_only: true\n---\nx")
    assert v.read("Bad.md")["local"] and by_path(v.brain())["Bad.md"]["local"]


@pytest.mark.parametrize("name", ["../x.md", "C:/Windows/win.ini", ".trash/Old.md", "Lab", "nope.md"])
def test_cannot_read_outside_the_notes(root, name):
    (root.parent / "x.md").write_text("no")
    with pytest.raises(ValueError):
        Vault(root).read(name)


def test_non_utf8_is_never_rewritten(root):
    (root / "Old.md").write_bytes(b"caf\xe9")
    v = Vault(root)
    with pytest.raises(ValueError):
        v.save("Old.md", "x", v.read("Old.md")["version"])
    assert (root / "Old.md").read_bytes() == b"caf\xe9"


def test_password_lockout_and_restart(tmp_path):
    a = Auth(tmp_path / "auth.json")
    with pytest.raises(ValueError):
        a.create("short")
    token = a.create("correct horse")
    assert "correct" not in (tmp_path / "auth.json").read_text() and token not in (tmp_path / "auth.json").read_text()
    with pytest.raises(ValueError):
        a.create("another one")
    assert Auth(tmp_path / "auth.json").check(token)
    for _ in range(5):
        with pytest.raises(ValueError, match="Wrong"):
            a.sign_in("nope nope")
    with pytest.raises(ValueError, match="Too many"):
        a.sign_in("correct horse")
    a.sign_out(token)
    assert not a.check(token)


@pytest.fixture
def client(root, tmp_path, monkeypatch):
    a, v = Auth(tmp_path / "auth.json"), Vault(root)
    monkeypatch.setattr(appmod, "auth", lambda: a)
    monkeypatch.setattr(appmod, "vault", lambda: v)
    return TestClient(appmod.app, base_url=BASE, headers={"origin": BASE})


def test_everything_private_needs_the_password(client):
    for url in ("/api/brain", "/api/note?path=Loose.md", "/api/search?q=x", "/api/claude", "/api/chats"):
        assert client.get(url).status_code == 401, url
    assert client.put("/api/note", json={}).status_code == 401
    with pytest.raises(WebSocketDisconnect) as e, client.websocket_connect("ws://127.0.0.1/ws", headers={"origin": BASE}):
        pass
    assert e.value.code == 4403


def test_signed_in_flow_and_other_sites(client):
    assert client.post("/api/auth/create", json={"password": "correct horse"}).status_code == 200
    b = client.get("/api/brain").json()
    assert client.get("/api/brain", params={"revision": b["revision"]}).json() == {"same": True}
    n = client.get("/api/note", params={"path": "Loose.md"}).json()
    body = {"path": "Loose.md", "text": "new", "version": n["version"]}
    assert client.put("/api/note", json=body, headers={"origin": "http://evil.example"}).status_code == 403
    assert client.put("/api/note", json=body).status_code == 200
    assert client.put("/api/note", json=body).status_code == 409
    assert client.get("/api/note", params={"path": "../x.md"}).status_code == 404
    client.post("/api/auth/sign-out")
    assert client.get("/api/brain").status_code == 401


def test_large_vault_is_fast(tmp_path):
    for i in range(2000):
        (tmp_path / f"n{i}.md").write_text(f"note {i} [[n{i // 2}]]")
    v = Vault(tmp_path)
    v.brain()
    start = time.perf_counter()
    v.brain()
    assert time.perf_counter() - start < 1.5
