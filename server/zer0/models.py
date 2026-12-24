"""The voice model files. They are only fetched by `python -m zer0.models`, never while ZER0 runs.
Each is checked against its size and SHA-256. The model.bin sums are the publisher's; the others
were taken from the first download (2026-12-24)."""
import hashlib
import sys
import urllib.request
from pathlib import Path

from .config import DATA

FOLDER = DATA / "models"
_HF = "https://huggingface.co/Systran/faster-whisper-{}/resolve/{}/{}"
_KOKORO = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/{}"


def _whisper(name: str, revision: str, size: int, sha: str) -> list[tuple]:
    small = {"config.json": (None, None), "tokenizer.json": (2128466, "929c5252409436dce1b38a75d1abbcb5e132d170d8e324e4e04ed915fa2d22df"),
             "vocabulary.txt": (422309, "ff77588746d3a2595d32ab5b69ffd7b95ce2441ac57533cb66fc3eb575a115cf")}
    return [(f"whisper-{name}/{f}", _HF.format(name, revision, f), n, digest)
            for f, (n, digest) in {"model.bin": (size, sha), **small}.items()]


FILES = [
    *_whisper("tiny.en", "0d3d19a32d3338f10357c0889762bd8d64bbdeba", 75537502, "1a5afae06a4db91c975c9a9d78be5cc110ee4ea022ad57d55492e4550e936b2a"),
    *_whisper("base.en", "3d3d5dee26484f91867d81cb899cfcf72b96be6c", 145216508, "2a166925539a16005f14ff328359f9b9adb9dc4fb631bb3b227526862e93e2ef"),
    ("kokoro/kokoro-v1.0.onnx", _KOKORO.format("kokoro-v1.0.onnx"), 325532387,
     "7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5"),
    ("kokoro/voices-v1.0.bin", _KOKORO.format("voices-v1.0.bin"), 28214398,
     "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d"),
]


def fetch(name: str, url: str, size: int | None, sha: str | None, folder: Path = FOLDER, opener=urllib.request.urlopen) -> bool:
    """Returns True if the file had to be downloaded. A file that doesn't match is thrown away."""
    path = folder / name
    if path.exists() and (size is None or path.stat().st_size == size):
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    part, digest = path.with_name(path.name + ".part"), hashlib.sha256()
    with opener(url) as src, open(part, "wb") as out:
        while block := src.read(1 << 20):
            digest.update(block)
            out.write(block)
    if (size is not None and part.stat().st_size != size) or (sha and digest.hexdigest() != sha):
        part.unlink()
        raise RuntimeError(f"{name} doesn't match what was expected, so it was not kept.")
    part.replace(path)
    print(f"{name}: {path.stat().st_size // 1_000_000} MB, sha256 {digest.hexdigest()}")
    return True


def main() -> None:
    for item in FILES:
        print(f"{item[0]} ...", flush=True)
        fetch(*item)
    print("Voice files are in", FOLDER)


if __name__ == "__main__":
    sys.exit(main())
