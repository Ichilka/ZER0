import hashlib
import io
from types import SimpleNamespace

import numpy as np
import pytest

from zer0 import models
from zer0.voice import RATE, NotReady, Voice, _Espeak, after_wake_word, read_wav, sentences, speakable, write_wav


def clip(seconds=1.0, rate=RATE):
    return write_wav(np.zeros(int(rate * seconds), np.float32), rate)


def test_only_zer0s_own_recordings_are_read():
    assert len(read_wav(clip())) == RATE
    for bad in (b"", b"not sound", clip(rate=44100), clip(121)):
        with pytest.raises(ValueError):
            read_wav(bad)


def test_hey_zero():
    assert after_wake_word("Hey Zero, what time is the backup?") == "what time is the backup?"
    assert after_wake_word("Hey, zero. Switch to Claude.") == "Switch to Claude."
    assert after_wake_word("hey Xero") == ""
    for no in ("What is zero times two?", "I said hey zero yesterday", "Hey there", ""):
        assert after_wake_word(no) is None


def test_auto_speaks_only_short_plain_answers():
    assert speakable("The backup runs at **21:30**.", True) == "The backup runs at 21:30."
    assert speakable("See [[Home IT|the IT note]].", True) == "See the IT note."
    for text in ("1. Open it\n2. Save it", "- one\n- two", "Run this:\n```\nls\n```", "| a | b |\n|---|---|\n| 1 | 2 |",
                 "Go to https://example.com now", "Read [this](x).", "word " * 61, "## Plan\nDo it."):
        assert speakable(text, True) == "", text
    spoken = speakable("## Plan\n- Open `it`\n```\nsecret code\n```\nSee https://example.com/a", False)
    assert "secret code" not in spoken and "http" not in spoken and "`" not in spoken and "Plan. Open it" in spoken


def test_sentences_are_short():
    parts = sentences("One. Two! " + "word " * 100)
    assert parts[:2] == ["One.", "Two!"] and all(len(p) <= 300 for p in parts) and " ".join(parts[2:]).split() == ["word"] * 100
    assert sentences("") == []


class Ears:
    def __init__(self, text):
        self.text, self.asked = text, []

    def transcribe(self, samples, **how):
        self.asked.append(how["language"])
        return iter([SimpleNamespace(text=f" {self.text} ")]), None


def test_hearing_uses_the_small_model_for_live_words(tmp_path):
    v = Voice(tmp_path)
    with pytest.raises(NotReady):
        v.hear(clip())
    for name in ("tiny.en", "base.en"):
        (tmp_path / f"whisper-{name}").mkdir()
        (tmp_path / f"whisper-{name}" / "model.bin").write_bytes(b"x")
    v._ears = {"tiny.en": Ears("live"), "base.en": Ears("final")}
    assert v.hear(clip()) == "final" and v.hear(clip(), quick=True) == "live"
    assert v.hear(clip(0.1)) == ""
    with v._hear_lock:  # busy: a live piece is dropped rather than queued
        assert v.hear(clip(), quick=True, wait=False) is None


def test_espeak_turns_words_into_sounds(tmp_path):
    v = Voice(tmp_path)
    vocab = {c: 1 for c in "abcdefghijklmnopqrstuvwxyz ˈˌː.,?əɛɪɒʌæɑɔʊɹðθʃʒŋɾɐɜᵻ"}
    sounds = v._sounds("Hello there, friend.", vocab, _Espeak())
    assert sounds.endswith(".") and "," in sounds and "h" in sounds
    with pytest.raises(NotReady):
        v.say("Hello", "am_michael")


def test_a_wrong_download_is_thrown_away(tmp_path):
    good = b"model bytes" * 100
    source = lambda _url: io.BytesIO(good)
    args = ("a/model.bin", "https://example.invalid/m", len(good), hashlib.sha256(good).hexdigest(), tmp_path, source)
    assert models.fetch(*args) is True and (tmp_path / "a/model.bin").read_bytes() == good
    assert models.fetch(*args) is False
    for size, sha in ((5, None), (len(good), "0" * 64)):
        with pytest.raises(RuntimeError):
            models.fetch("b/model.bin", "u", size, sha, tmp_path, source)
    assert not list((tmp_path / "b").iterdir())


def test_voice_routes_need_a_sign_in_and_give_text_back(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from zer0 import app as appmod
    from zer0.auth import Auth

    v = Voice(tmp_path / "models")
    monkeypatch.setattr(v, "hear", lambda data, quick, wait: "Hey Zero, lights on" if quick else "final words")
    monkeypatch.setattr(appmod, "voice", lambda: v)
    a = Auth(tmp_path / "auth.json")
    monkeypatch.setattr(appmod, "auth", lambda: a)
    web = TestClient(appmod.app, base_url="http://127.0.0.1", headers={"origin": "http://127.0.0.1"})
    assert web.post("/api/voice/hear", content=clip()).status_code == 401
    assert web.post("/api/auth/create", json={"password": "long enough pw"}).status_code == 200
    assert web.get("/api/voice").json() == {"hear": False, "speak": False}
    assert web.post("/api/voice/hear", content=clip()).json() == {"text": "final words"}
    assert web.post("/api/voice/hear?wake=1", content=clip()).json() == {"command": "lights on"}
    assert web.post("/api/voice/hear", content=b"0" * (RATE * 2 * 121)).status_code == 400
    assert web.post("/api/voice/plan", json={"text": "It is done. All good.", "auto": True}).json() == {"sentences": ["It is done.", "All good."]}
    assert web.post("/api/voice/say", json={"text": "Hi"}).status_code == 400  # no voice files here
    assert web.post("/api/voice/hear", content=clip(), headers={"origin": "https://evil.example"}).status_code == 403


def test_old_voice_names_and_a_quick_first_piece():
    from zer0.voice import OLD_VOICES, VOICES, quick_start
    assert len(VOICES) == 28 and set(OLD_VOICES.values()) <= set(VOICES)
    from zer0 import prefs
    assert prefs.CHECK["voice"]("clear") == "af_heart" and prefs.CHECK["voice"]("bm_george") == "bm_george"
    with pytest.raises(ValueError):
        prefs.CHECK["voice"]("zz_nobody")
    long = "The backup runs every day at thirteen hundred, and it usually takes about twenty minutes to finish."
    assert quick_start([long, "Done."]) == ["The backup runs every day at thirteen hundred,", "and it usually takes about twenty minutes to finish.", "Done."]
    assert quick_start(["Short, sweet."]) == ["Short, sweet."] and quick_start([]) == []


def test_speaking_speed_is_kept_in_range(tmp_path):
    from zer0.prefs import Prefs
    p = Prefs(tmp_path)
    assert p.get("speed") == 1.0
    p.change({"speed": 1.25})
    assert p.get("speed") == 1.25
    for bad in (3, 0.1, "fast", True):
        with pytest.raises(ValueError):
            p.change({"speed": bad})
