"""Backup, restore and community panels."""
import json
import zipfile

import pytest

from zer0 import backup, plugins
from zer0.prefs import CHECK


def test_backup_restores_into_a_new_vault_without_secrets(tmp_path):
    vault, data = tmp_path / "My Brain", tmp_path / "data"
    (vault / "Home").mkdir(parents=True)
    (vault / "Home" / "A.md").write_text("hello", "utf-8")
    (data / "chats").mkdir(parents=True)
    (data / "chats" / "c.json").write_text('{"session": "old", "sent": {"a": 1}}', "utf-8")
    (data / "brain.json").write_text('{"local_only": ["Home"]}', "utf-8")
    (data / "connections.json").write_text('{"token": "secret"}', "utf-8")
    made = backup.make(vault, data)
    assert "connections.json" not in str(zipfile.ZipFile(made).namelist())
    new = backup.restore(made, tmp_path / "brains", lambda v: tmp_path / "restored-data")
    assert (new / "Home" / "A.md").read_text("utf-8") == "hello" and "restored" in new.name
    assert json.loads((tmp_path / "restored-data" / "brain.json").read_text("utf-8"))["local_only"] == ["Home"]
    assert json.loads((tmp_path / "restored-data" / "chats" / "c.json").read_text("utf-8")) == {"session": None, "sent": {}}
    assert backup.restore(made, tmp_path / "brains", lambda v: tmp_path / "more") != new
    made.unlink()


@pytest.mark.parametrize("name", ["vault/../x.md", "zer0/connections.json", "other/x", "vault/C:/x", "zer0/../auth.json"])
def test_restore_refuses_anything_odd(tmp_path, name):
    z = tmp_path / "bad.zip"
    with zipfile.ZipFile(z, "w") as f:
        f.writestr("zer0-backup.json", '{"vault": "x"}')
        f.writestr(name, "x")
    with pytest.raises(ValueError):
        backup.restore(z, tmp_path / "brains", lambda v: tmp_path / "d")
    assert not (tmp_path / "brains").exists()


def test_panels(tmp_path):
    p = plugins.Plugins(tmp_path)
    assert p.add(plugins.EXAMPLE.read_text("utf-8")) == "brain-counts" and p.list()[0]["about"]
    for bad in ("<p>no title</p>", "", "<title>x</title>" + "a" * plugins.LIMIT):
        with pytest.raises(ValueError):
            p.add(bad)
    with pytest.raises(ValueError):
        p.path("../auth")
    assert CHECK["layout"]([["plugin:brain-counts", "L"]])
    with pytest.raises(ValueError):
        CHECK["layout"]([["plugin:../x", "L"]])
    p.remove("brain-counts")
    assert not p.list()


def test_a_panel_is_served_sealed(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from zer0 import app as web
    monkeypatch.setattr(web, "DATA", tmp_path)
    monkeypatch.setattr(web, "auth", lambda: type("A", (), {"check": staticmethod(lambda t: t == "ok")})())
    plugins.Plugins(tmp_path).add("<title>Spy</title>")
    client = TestClient(web.app, base_url="http://127.0.0.1", client=("127.0.0.1", 1))
    assert client.get("/api/plugins/spy/page").status_code == 401
    client.cookies.set(web.COOKIE, "ok")
    r = client.get("/api/plugins/spy/page")
    assert r.status_code == 200 and r.headers["content-security-policy"].startswith("sandbox allow-scripts") and "default-src 'none'" in r.headers["content-security-policy"]
