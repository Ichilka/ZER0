"""One zip with the vault and what ZER0 keeps about it. Restoring always makes a new vault, so
nothing is ever written over. Sign-ins, tokens and keys are never included."""
import json
import os
import shutil
import tempfile
import zipfile
from datetime import datetime
from pathlib import Path, PurePosixPath

# What ZER0 keeps per vault that is safe to carry. connections.json holds tokens, so it isn't here.
KEPT = ("chats", "uploads", "filings", "brain.json", "skills.json", "learn.json", "briefing.json")
LIMIT, MOST = 2 * 1024 ** 3, 100_000


def _files(folder: Path):
    for root, dirs, names in os.walk(folder):
        dirs[:] = [d for d in dirs if not os.path.islink(os.path.join(root, d)) and d != ".git"]
        for name in names:
            path = Path(root) / name
            if not path.is_symlink() and path.is_file():
                yield path


def make(vault: Path, data: Path) -> Path:
    """Write the zip to a temporary file and return it."""
    handle, name = tempfile.mkstemp(prefix="zer0-backup-", suffix=".zip")
    os.close(handle)
    with zipfile.ZipFile(name, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("zer0-backup.json", json.dumps({"vault": vault.name, "made": datetime.now().isoformat(timespec="seconds")}))
        for path in _files(vault):
            z.write(path, "vault/" + path.relative_to(vault).as_posix())
        for item in KEPT:
            source = data / item
            for path in _files(source) if source.is_dir() else [source] if source.is_file() else []:
                z.write(path, "zer0/" + path.relative_to(data).as_posix())
    return Path(name)


def restore(source: Path, brains: Path, data_for) -> Path:
    """Unpack into a new folder under `brains`. `data_for(vault)` says where ZER0 keeps that vault's things."""
    try:
        z = zipfile.ZipFile(source)
    except zipfile.BadZipFile:
        raise ValueError("That isn't a ZER0 backup.") from None
    with z:
        entries = [i for i in z.infolist() if not i.is_dir()]
        try:
            label = str(json.loads(z.read("zer0-backup.json"))["vault"])
        except (KeyError, ValueError, TypeError):
            raise ValueError("That isn't a ZER0 backup.") from None
        if len(entries) > MOST or sum(i.file_size for i in entries) > LIMIT:
            raise ValueError("That backup is too large.")
        wanted = []
        for info in entries:
            if info.filename == "zer0-backup.json":
                continue
            parts = PurePosixPath(info.filename).parts
            bad = len(parts) < 2 or parts[0] not in ("vault", "zer0") or any(p in ("..", "") or "\\" in p or ":" in p for p in parts)
            if bad or (parts[0] == "zer0" and parts[1] not in KEPT):
                raise ValueError("That backup holds something ZER0 didn't put there, so none of it was restored.")
            wanted.append((info, parts))
        clean = "".join(c for c in label if c.isalnum() or c in " -_").strip()[:40] or "Vault"
        vault, n = brains / f"{clean} restored {datetime.now():%Y-%m-%d}", 2
        while vault.exists():
            vault, n = brains / f"{clean} restored {datetime.now():%Y-%m-%d} {n}", n + 1
        vault.mkdir(parents=True)
        data = data_for(vault)
        for info, parts in wanted:
            target = (vault if parts[0] == "vault" else data).joinpath(*parts[1:])
            target.parent.mkdir(parents=True, exist_ok=True)
            with z.open(info) as src, open(target, "wb") as out:
                shutil.copyfileobj(src, out)
    for path in (data / "chats").glob("*.json") if (data / "chats").is_dir() else []:
        _forget_session(path)
    return vault


def _forget_session(path: Path) -> None:
    """Claude's side of a chat stays on the old machine, so the chat picks up from its saved text."""
    try:
        chat = json.loads(path.read_text("utf-8"))
        chat.update(session=None, sent={})
    except (OSError, ValueError, AttributeError):
        return
    path.write_text(json.dumps(chat, ensure_ascii=False), "utf-8")
