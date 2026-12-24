"""Hearing and speaking, all on this computer. No audio or text leaves it.

Hearing is faster-whisper. Speaking is the Kokoro model (Apache 2.0) run directly with
onnxruntime; the separate espeak-ng program turns words into sounds."""
import ctypes
import io
import json
import os
import re
import shutil
import subprocess
import threading
import time
import wave
from pathlib import Path

from .models import FOLDER

RATE, VOICE_RATE = 16000, 24000
LONGEST = 120  # seconds of speech in one go
# Kokoro's English voices: a = American, b = British; f = woman, m = man.
VOICES = tuple(f"{group}_{name}" for group, names in (
    ("af", "heart bella nicole aoede kore sarah nova alloy sky jessica river"),
    ("am", "michael fenrir puck echo eric liam onyx santa adam"),
    ("bf", "emma isabella alice lily"), ("bm", "george fable lewis daniel")) for name in names.split())
OLD_VOICES = {"calm": "am_michael", "bright": "af_bella", "clear": "af_heart"}  # settings saved before the drop-down
AUTO_WORDS = 60  # longer answers stay as text in Auto (guess)
# The processors this container may use, not all the host has. Told this, onnxruntime doesn't try to pin threads to the others.
CORES = len(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else os.cpu_count() or 4
_VOCAB = Path(__file__).parent / "defaults" / "kokoro_vocab.json"
_PUNCTUATION = re.compile(r"([;:,.!?—…\"()“”]+)")
_WAKE = re.compile(r"^\W*(?:hey|hay|hi|a)[\s,.!-]+(?:zero|zer0|zeroh|xero|hero|0)\b[\s,.!?:;-]*", re.I)


class NotReady(ValueError):
    pass


def read_wav(data: bytes):
    """16 kHz, one channel, 16 bit: what ZER0's page records."""
    import numpy as np
    try:
        with wave.open(io.BytesIO(data)) as w:
            if (w.getframerate(), w.getnchannels(), w.getsampwidth()) != (RATE, 1, 2):
                raise ValueError("That recording is in the wrong format.")
            if w.getnframes() > RATE * LONGEST:
                raise ValueError("That recording is too long. Two minutes is the most.")
            frames = w.readframes(w.getnframes())
    except (wave.Error, EOFError):
        raise ValueError("That isn't a recording ZER0 can read.") from None
    return np.frombuffer(frames, np.int16).astype(np.float32) / 32768


def write_wav(samples, rate: int = VOICE_RATE) -> bytes:
    import numpy as np
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes((np.clip(samples, -1, 1) * 32767).astype(np.int16).tobytes())
    return out.getvalue()


def after_wake_word(text: str) -> str | None:
    """What came after "Hey Zero", or None if it wasn't said first."""
    found = _WAKE.match(text)
    return None if not found else text[found.end():].strip()


def speakable(text: str, auto: bool) -> str:
    """The words to say. In Auto: nothing unless it is short, with no steps, code, links or tables."""
    if auto and (re.search(r"```|https?://|\[[^\]]+\]\(|^\s*\|.*\|\s*$|^\s*(?:\d+[.)]|[-*+])\s+|^#{1,6}\s", text, re.M) or len(text.split()) > AUTO_WORDS):
        return ""
    text = re.sub(r"```.*?(?:```|\Z)", " (code, on screen) ", text, flags=re.S)
    text = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]", r"\1", text)
    text = re.sub(r"https?://\S+", "a link", text)
    text = re.sub(r"^\s*\|?[\s:|-]+\|[\s:|-]*$", "", text, flags=re.M)
    text = re.sub(r"^\s*(?:#{1,6}|>|[-*+])\s+", "", text, flags=re.M)
    text = re.sub(r"[*_`~|]+", "", text)
    return re.sub(r"[ \t]*\n\s*", ". ", text.strip()).replace("..", ".").replace(":.", ":")


def sentences(text: str, longest: int = 300) -> list[str]:
    """Short pieces, so the first one can play while the rest are still being made."""
    out: list[str] = []
    for part in re.split(r"(?<=[.!?…])\s+", text.strip()):
        while len(part) > longest:
            cut = part.rfind(" ", 0, longest)
            cut = cut if cut > 0 else longest
            out.append(part[:cut])
            part = part[cut:].strip()
        if part:
            out.append(part)
    return out


def quick_start(parts: list[str]) -> list[str]:
    """Break a long first sentence at a comma, so sound starts sooner."""
    cut = re.search(r"^.{20,90}?[,;:](?= )", parts[0]) if parts and len(parts[0]) > 70 else None
    return [cut[0], parts[0][cut.end():].strip(), *parts[1:]] if cut else parts


class _Espeak:
    """Words to IPA sounds. The installed espeak-ng program, or its library where there is no program (Windows development)."""

    def __init__(self):
        self.program = shutil.which("espeak-ng")
        self.lib = None
        if not self.program:
            import espeakng_loader
            self.lib = ctypes.cdll.LoadLibrary(espeakng_loader.get_library_path())
            if self.lib.espeak_Initialize(2, 0, str(espeakng_loader.get_data_path()).encode(), 0) <= 0:
                raise NotReady("espeak-ng did not start.")
            self.lib.espeak_SetVoiceByName(b"en-us")
            self.lib.espeak_TextToPhonemes.restype = ctypes.c_char_p

    def __call__(self, text: str, accent: str = "en-us") -> str:
        if self.program:
            out = subprocess.run([self.program, "-q", "--ipa", "-v", accent, "--stdin"], input=text, capture_output=True,
                                 encoding="utf-8", timeout=30, check=True).stdout
        else:
            self.lib.espeak_SetVoiceByName(accent.encode())
            pointer, parts = ctypes.c_char_p(text.encode()), []
            while pointer.value is not None:
                parts.append(self.lib.espeak_TextToPhonemes(ctypes.byref(pointer), 1, 0x02).decode())
            out = " ".join(parts)
        return " ".join(re.sub(r"\([a-z-]+\)", "", out).split())


class Voice:
    def __init__(self, folder: Path = FOLDER):
        self.folder = folder
        self._hear_lock, self._say_lock = threading.Lock(), threading.Lock()
        self._ears: dict = {}
        self._mouth = None

    def can_hear(self) -> bool:
        return all((self.folder / f"whisper-{m}" / "model.bin").exists() for m in ("tiny.en", "base.en"))

    def can_speak(self) -> bool:
        return all((self.folder / "kokoro" / f).exists() for f in ("kokoro-v1.0.onnx", "voices-v1.0.bin"))

    def _model(self, name: str):
        if name not in self._ears:
            from faster_whisper import WhisperModel
            self._ears[name] = WhisperModel(str(self.folder / f"whisper-{name}"), device="cpu", compute_type="int8")
        return self._ears[name]

    def hear(self, wav: bytes, quick: bool = False, wait: bool = True) -> str | None:
        """`quick`: the small model, for words shown while you talk and for the wake word.
        `wait=False`: give up (None) if it is busy, because a newer piece is coming anyway."""
        samples = read_wav(wav)
        if not self.can_hear():
            raise NotReady("Dictation isn't set up on this computer yet.")
        if len(samples) < RATE // 4:
            return ""
        if not self._hear_lock.acquire(blocking=wait):
            return None
        try:
            parts, _ = self._model("tiny.en" if quick else "base.en").transcribe(
                samples, language="en", beam_size=1, vad_filter=True, condition_on_previous_text=False, initial_prompt="Hey Zero.")
            return " ".join(p.text.strip() for p in parts).strip()
        finally:
            self._hear_lock.release()

    def _load_mouth(self):
        if not self._mouth:
            import numpy as np
            import onnxruntime as ort
            options = ort.SessionOptions()
            options.intra_op_num_threads = CORES
            session = ort.InferenceSession(str(self.folder / "kokoro" / "kokoro-v1.0.onnx"), options, providers=["CPUExecutionProvider"])
            self._mouth = (session, np.load(self.folder / "kokoro" / "voices-v1.0.bin"), json.loads(_VOCAB.read_text("utf-8")), _Espeak())
        return self._mouth

    def warm(self) -> None:
        """Load the models before anyone is waiting for them."""
        if self.can_hear():
            with self._hear_lock:
                self._model("tiny.en"), self._model("base.en")
        if self.can_speak():
            self.say("Ready.", VOICES[0])

    def _sounds(self, text: str, vocab: dict, espeak, accent: str = "en-us") -> str:
        out = ""
        for i, piece in enumerate(_PUNCTUATION.split(text)):
            if i % 2:
                out += piece
            elif piece.strip():
                out += " " + espeak(piece.strip(), accent)
        return "".join(c for c in out if c in vocab).strip()

    def say(self, text: str, choice: str, speed: float = 1.0) -> bytes:
        """One piece of speech as a WAV file. The page asks sentence by sentence, so it starts sooner."""
        if not self.can_speak():
            raise NotReady("The voice isn't set up on this computer yet.")
        import numpy as np
        name = OLD_VOICES.get(choice, choice)
        if name not in VOICES:
            raise ValueError("ZER0 doesn't have that voice.")
        with self._say_lock:
            session, voices, vocab, espeak = self._load_mouth()
            left, audio = self._sounds(text[:1000], vocab, espeak, "en-gb" if name[0] == "b" else "en-us"), []
            while left:  # the model takes 510 sounds at a time
                cut = len(left) if len(left) <= 500 else max(left.rfind(" ", 0, 500), 1)
                piece, left = left[:cut], left[cut:].strip()
                ids = [vocab[c] for c in piece if c in vocab]
                names = [i.name for i in session.get_inputs()]
                feed = {names[0]: np.array([[0, *ids, 0]], np.int64), "style": voices[name][len(ids)].astype(np.float32),
                        "speed": np.array([speed], np.float32)}
                audio.append(session.run(None, feed)[0].reshape(-1))
        return write_wav(np.concatenate(audio) if audio else np.zeros(1, np.float32))


def speed_test() -> None:
    """`zer0 speed`: how long this computer takes to speak a sentence and to hear it again."""
    import numpy as np
    voice = Voice()
    sentence = "The backup runs at thirteen hundred every day, and takes about twenty minutes."
    voice.say("Warming up.", VOICES[0])
    start = time.perf_counter()
    wav = voice.say(sentence, VOICES[0])
    spoke = time.perf_counter() - start
    with wave.open(io.BytesIO(wav)) as w:
        long = w.getnframes() / w.getframerate()
        audio = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
    at16k = np.interp(np.arange(0, len(audio), VOICE_RATE / RATE), np.arange(len(audio)), audio)
    heard = write_wav(at16k, RATE)
    print(f"Speaking: {spoke:.1f} s for {long:.1f} s of speech")
    for quick, label in ((True, "live words"), (False, "final words")):
        voice.hear(heard, quick)
        start = time.perf_counter()
        text = voice.hear(heard, quick)
        print(f"Hearing ({label}): {time.perf_counter() - start:.1f} s for {long:.1f} s of speech: {text}")


if __name__ == "__main__":
    speed_test()
