"""Connecting Claude with an API key."""
import asyncio

import pytest

from zer0.providers import claude as provider

KEY = "sk-ant-api03-" + "x" * 30 + "ABCD"


@pytest.fixture(autouse=True)
def alone(tmp_path, monkeypatch):
    monkeypatch.delenv("ZER0_API_KEY", raising=False)
    monkeypatch.setattr(provider, "DATA", tmp_path)
    monkeypatch.setattr(provider, "KEY_FILE", tmp_path / "claude-key")
    monkeypatch.setattr(provider, "plan", None)
    monkeypatch.setattr(provider, "check_key", lambda key: None)


def test_nothing_is_sent_without_a_key():
    assert provider.sign_in_status()["signedIn"] is False
    out = asyncio.run(provider.once("s", "p", {"type": "object"}))
    assert out["status"] == "error" and out["kind"] == "signin"
    assert asyncio.run(provider.research("s", "q"))["status"] == "error"
    assert asyncio.run(provider.usage_now()) is None


def test_the_key_is_saved_and_never_shown_again():
    provider.save_key(f"  {KEY}\n")
    status = provider.sign_in_status()
    assert status == {**status, "signedIn": True, "mode": "api", "keyEnd": "ABCD"}
    assert KEY not in str(status)
    assert provider._env()["ANTHROPIC_API_KEY"] == KEY
    provider.remove_key()
    assert provider.sign_in_status()["signedIn"] is False


def test_a_wrong_key_is_not_saved(monkeypatch):
    with pytest.raises(ValueError):
        provider.save_key("hello")

    def refuse(key):
        raise ValueError("Anthropic didn't accept that key.")
    monkeypatch.setattr(provider, "check_key", refuse)
    with pytest.raises(ValueError):
        provider.save_key(KEY)
    assert not provider.KEY_FILE.exists()


def test_the_month_adds_up():
    provider.save_key(KEY)

    class Result:
        total_cost_usd = 0.25
    assert provider._count(Result, 0.0) == 0.25
    Result.total_cost_usd = 0.40  # the running total of the same start
    provider._count(Result, 0.25)
    assert round(provider.spent(), 2) == 0.40
    assert asyncio.run(provider.usage_now())["plan"] == "api"
