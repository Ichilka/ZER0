"""ZER0 server."""
import asyncio
import contextlib
import logging
import os
import tempfile
import threading
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request, Response, WebSocket
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from starlette.background import BackgroundTask
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import backup, hermes, learn
from .attachments import LIMIT
from .auth import DAYS, Auth
from .connections import PRESETS
from .librarian import redact
from . import setup
from .config import BRAINS, DATA, HOSTS, PROXY, SERVICE, SHARED, WEB, brain_data, clean_environment, vault_path
from .door import Door
from .hub import Hub
from .plugins import EXAMPLE, LIMIT as PANEL_LIMIT, POLICY as PANEL_POLICY, Plugins
from .push import Push, session
from .prefs import CHECK, MODELS, Prefs
from .providers import claude as provider
from .vault import Conflict, Vault
from .voice import LONGEST, RATE, VOICES, Voice, after_wake_word, quick_start, sentences, speakable

COOKIE = "zer0_session"
log = logging.getLogger("uvicorn.error")
clean_environment()


@contextlib.asynccontextmanager
async def lifespan(_app):
    if auth().need_code:
        log.info("Setup code for the first password: %s", auth().code_file.read_text("utf-8"))
    _start()
    threading.Thread(target=voice().warm, daemon=True).start()
    alerts = asyncio.create_task(_alerts())
    yield
    alerts.cancel()
    await _stop()


_loop: asyncio.Task | None = None


def _start() -> None:
    global _loop
    _loop = asyncio.create_task(hub().run())


_watching: dict[asyncio.Queue, bool] = {}  # open pages, and whether someone is looking


async def _alerts() -> None:
    while True:
        await asyncio.sleep(2)
        try:
            await push().check(hub(), any(_watching.values()))
        except Exception:
            log.exception("Phone alerts failed")


async def _stop() -> None:
    _loop.cancel()
    await hub().close()
    for made in (hub, vault, prefs):
        made.cache_clear()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@lru_cache(1)
def auth() -> Auth:
    return Auth(DATA / "auth.json", SHARED)


@lru_cache(1)
def push() -> Push:
    return Push(DATA / "push.json", auth().alive)


@lru_cache(1)
def vault() -> Vault:
    return Vault(vault_path(Prefs(DATA).get("vault")))


@lru_cache(1)
def prefs() -> Prefs:
    return Prefs(DATA, brain_data(vault().root))


@lru_cache(1)
def hub() -> Hub:
    return Hub(vault(), brain_data(vault().root), provider, prefs=prefs())


def same_site(headers) -> bool:
    return urlsplit(headers.get("origin", "")).netloc == headers.get("host")


@app.middleware("http")
async def guard(request: Request, call_next):
    path = request.url.path
    if request.method not in ("GET", "HEAD") and not same_site(request.headers):
        return JSONResponse({"detail": "Blocked: request came from another site."}, 403)
    private = path.startswith("/api/") and not path.startswith("/api/auth")
    if private and not auth().check(request.cookies.get(COOKIE)):
        return JSONResponse({"detail": "Sign in first."}, 401)
    response = await call_next(request)
    if path.startswith("/api/plugins/") and path.endswith("/page"):
        response.headers["Content-Security-Policy"] = PANEL_POLICY
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
        "font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    if path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    elif not path.startswith("/assets/"):  # after an update, phones must not keep the old page
        response.headers["Cache-Control"] = "no-cache"
    return response


app.add_middleware(TrustedHostMiddleware, allowed_hosts=HOSTS)
app.add_middleware(Door, proxy=PROXY)  # added last, so it runs first


@app.exception_handler(ValueError)
async def bad_value(_request, error: ValueError):
    return JSONResponse({"detail": str(error)}, 400)


@app.exception_handler(Conflict)
async def conflict(_request, _error):
    return JSONResponse({"detail": "This note changed somewhere else since you opened it."}, 409)


# --- password ---

class Password(BaseModel):
    password: str = Field(max_length=200)
    code: str = Field("", max_length=40)


@app.get("/api/auth")
def auth_state(request: Request):
    return {"ready": auth().ready, "code": auth().need_code, "signedIn": auth().check(request.cookies.get(COOKIE))}


def _signed_in(request: Request, token: str) -> Response:
    response = JSONResponse({"ok": True})
    response.set_cookie(COOKIE, token, max_age=DAYS * 86400, httponly=True, samesite="strict", secure=request.url.scheme == "https")
    return response


@app.post("/api/auth/create")
def auth_create(body: Password, request: Request):
    return _signed_in(request, auth().create(body.password, body.code))


@app.post("/api/auth/sign-in")
def auth_sign_in(body: Password, request: Request):
    return _signed_in(request, auth().sign_in(body.password))


@app.post("/api/auth/sign-out")
async def auth_sign_out(request: Request):
    hub().drop(request.cookies.get(COOKIE) or "")
    auth().sign_out(request.cookies.get(COOKIE))
    response = JSONResponse({"ok": True})
    response.delete_cookie(COOKIE)
    return response


class NewPassword(BaseModel):
    old: str = Field(max_length=200)
    new: str = Field(max_length=200)


@app.put("/api/password")
async def change_password(body: NewPassword, request: Request):
    token = request.cookies.get(COOKIE) or ""
    await asyncio.to_thread(auth().change, body.old, body.new, token)
    for other in set(hub().listeners.values()) - {token}:
        hub().drop(other)
    return {"ok": True}


# --- phone alerts ---

class Phone(BaseModel):
    subscription: dict
    zone: str = Field(max_length=60)
    name: str = Field(max_length=60)


class Endpoint(BaseModel):
    endpoint: str = Field(max_length=2000)


@app.get("/api/push")
def read_push(request: Request):
    me = session(request.cookies.get(COOKIE) or "")
    return {"key": push().key, "phones": [{"name": p["name"], "endpoint": p["url"], "here": p["session"] == me} for p in push().phones()]}


@app.post("/api/push")
def add_phone(body: Phone, request: Request):
    push().add(body.subscription, request.cookies.get(COOKIE) or "", body.zone, body.name)
    return {"ok": True}


@app.delete("/api/push")
def remove_phone(body: Endpoint):
    push().remove(body.endpoint)
    return {"ok": True}


@app.post("/api/push/test")
def test_phone(body: Endpoint):
    phone = next((p for p in push().phones() if p["url"] == body.endpoint), None)
    status = push().tell(phone, "ZER0 can reach you", "Phone alerts work.", "test", True) if phone else 410
    if not 200 <= status < 300:
        raise ValueError("This device no longer gets alerts. Turn them off and on again." if status in (404, 410) else f"The alert service didn't accept it (status {status}). Check the server's internet.")
    return {"ok": True}


# --- settings and setup ---

@app.get("/api/settings")
def read_settings():
    """What the settings page needs besides the settings themselves, which every page already has."""
    root, known = vault().root, prefs().get("vaults")
    return {"path": str(root), "name": root.name, "fixed": bool(os.environ.get("ZER0_VAULT")), "service": SERVICE, "sample": root == (DATA / "Sample Brain").resolve(),
            "vaults": [{"path": p, "name": Path(p).name} for p in known if Path(p) != root and Path(p).is_dir()],
            "rules": vault().note("ORCHESTRATOR.md") is not None, "agents": hub().agents.list(provider.NAME), "models": [*MODELS, "fable"]}


@app.patch("/api/settings")
async def change_settings(body: dict):
    hub().change(body)
    return {"ok": True}


class Allow(BaseModel):
    allowed: bool


@app.put("/api/agents/{agent}")
async def allow_agent(agent: str, body: Allow):
    await asyncio.to_thread(hub().agents.allow, agent, provider.NAME, body.allowed)
    return {"ok": True}


class On(BaseModel):
    on: bool


@app.post("/api/agents/{agent}/on")
async def switch_agent(agent: str, body: On):
    hub().change(await asyncio.to_thread(hub().agents.switch, agent, body.on))
    if body.on and agent in ("daily-briefing", "research-helper"):
        await asyncio.to_thread(hub().agents.create, agent)
    return {"ok": True}


class Wish(BaseModel):
    name: str = Field(max_length=60)
    job: str = Field(min_length=1, max_length=2000)


DRAFT = {"type": "object", "additionalProperties": False, "required": ["description", "rules"], "properties": {
    "description": {"type": "string", "description": "one line: what it does and when to use it"},
    "rules": {"type": "string", "description": "the agent's instructions in markdown, under 200 words"}}}


@app.post("/api/agents/draft")
async def draft_agent(body: Wish):
    """Claude writes the agent from the user's own words; nothing is saved until they say so."""
    system = ("Write the instructions for a small helper inside a personal assistant. It can search the user's notes, and look up the web "
              "only if the Research Helper is on. It can't send, buy or delete anything without the user's Go. Start the rules with 'You are the <name>.' "
              "Use only what the user asked for.")
    out = await provider.once(system, f"Name: {body.name}\nWhat it should do: {body.job}", DRAFT, "sonnet" if "sonnet" not in prefs().get("never") else "haiku")
    if out["status"] != "done":
        raise ValueError(out["text"])
    return out["data"]


class NewAgent(BaseModel):
    name: str = Field(max_length=60)
    description: str = Field("", max_length=300)
    rules: str = Field(max_length=8000)


@app.post("/api/agents")
async def add_agent(body: NewAgent):
    agent = await asyncio.to_thread(hub().agents.add, body.name, body.description, body.rules)
    await asyncio.to_thread(vault().log, f'Agent "{body.name}" created: agents/{agent}.md')
    hub().changed()
    return {"id": agent, "path": f"agents/{agent}.md"}


@app.get("/api/learned")
def learned():
    h, memory = hub(), []
    for path, limit in hermes.MEMORY_LIMITS.values():
        text = learn.memory_text(vault(), path)
        memory.append({"path": path, "used": len(text or ""), "limit": limit, "exists": text is not None})
    return {"memory": memory, "skills": sorted(h.skills.all().values(), key=lambda s: s["name"])}


@app.get("/api/briefing")
def briefing():
    return {**hub().briefing.data, "spoken": hub().briefing.spoken() if hub().briefing.data else ""}


@app.post("/api/briefing/make")
async def make_briefing():
    await hub().make_briefing()
    return briefing()


class Tick(BaseModel):
    id: str = Field(max_length=300)
    done: bool


@app.post("/api/briefing/tick")
def tick_briefing(body: Tick):
    hub().briefing.tick(body.id, body.done)
    return {"ok": True}


@app.post("/api/briefing/seen")
def seen_briefing():
    hub().briefing.data["seen"] = True
    hub().briefing.keep()
    hub().changed()
    return {"ok": True}


class Link(BaseModel):
    name: str = Field(max_length=40)
    url: str = Field(max_length=500)
    token: str = Field("", max_length=4000)


class LinkChange(BaseModel):
    on: bool | None = None
    off: list[str] | None = Field(None, max_length=200)


@app.get("/api/connections")
def connections():
    return {"presets": PRESETS, "connections": hub().connections.public()}


@app.post("/api/connections")
async def add_connection(body: Link):
    await hub().connections.add(body.name, body.url, body.token)
    await asyncio.to_thread(vault().log, f"Connected {' '.join(body.name.split())}")
    await hub().reconnect()
    return connections()


@app.patch("/api/connections/{cid}")
async def change_connection(cid: str, body: LinkChange):
    hub().connections.change(cid, body.on, body.off)
    await hub().reconnect()
    return connections()


@app.post("/api/connections/{cid}/refresh")
async def refresh_connection(cid: str):
    await hub().connections.refresh(cid)
    await hub().reconnect()
    return connections()


@app.delete("/api/connections/{cid}")
async def remove_connection(cid: str):
    name = hub().connections.all.get(cid, {}).get("name", cid)
    hub().connections.remove(cid)
    await asyncio.to_thread(vault().log, f"Disconnected {name}")
    await hub().reconnect()
    return connections()


def plugins() -> Plugins:
    return Plugins(DATA)


@app.get("/api/plugins")
def list_plugins():
    return {"plugins": plugins().list()}


class Panel(BaseModel):
    html: str = Field(max_length=PANEL_LIMIT)


@app.post("/api/plugins")
def add_plugin(body: Panel):
    return {"id": plugins().add(body.html), "plugins": plugins().list()}


@app.post("/api/plugins/example")
def add_example():
    return add_plugin(Panel(html=EXAMPLE.read_text("utf-8")))


@app.get("/api/plugins/{pid}/page")
def plugin_page(pid: str):
    return HTMLResponse(plugins().path(pid).read_text("utf-8", "replace"))


@app.delete("/api/plugins/{pid}")
def remove_plugin(pid: str):
    plugins().remove(pid)
    hub().change({"layout": [x for x in hub().settings.get("layout") if x[0] != f"plugin:{pid}"]})
    return list_plugins()


@app.get("/api/backup")
async def download_backup():
    root = vault().root
    made = await asyncio.to_thread(backup.make, root, brain_data(root))
    return FileResponse(made, media_type="application/zip", filename=f"zer0-backup-{datetime.now():%Y-%m-%d}.zip",
                        background=BackgroundTask(made.unlink, missing_ok=True))


@app.post("/api/backup/restore")
async def restore_backup(request: Request):
    handle, name = tempfile.mkstemp(prefix="zer0-restore-", suffix=".zip")
    try:
        size = 0
        with os.fdopen(handle, "wb") as out:
            async for part in request.stream():
                size += len(part)
                if size > backup.LIMIT:
                    raise ValueError("That backup is too large.")
                out.write(part)
        made = await asyncio.to_thread(backup.restore, Path(name), BRAINS, brain_data)
    finally:
        Path(name).unlink(missing_ok=True)
    return {"name": made.name, "path": str(made)}


@app.post("/api/report")
def report():
    """The last activity lines, for a problem report. Nothing is sent anywhere."""
    note = vault().note("Log.md")
    lines = note.text.strip().split("\n")[-50:] if note else []
    return {"lines": redact("\n".join(lines))[0]}


@app.post("/api/open/{what}")
def open_own_file(what: str):
    """Make sure an instructions file exists, so it can be edited like any note."""
    if what != "orchestrator":
        return {"path": hub().agents.create(what)}
    if vault().note("ORCHESTRATOR.md") is None:
        setup.write_rules(vault(), setup.starter())
    return {"path": "ORCHESTRATOR.md"}


@app.get("/api/folders")
def list_folders(path: str = ""):
    return setup.folders(path)


@app.get("/api/look")
def look_at_folder(path: str):
    return setup.look(path)


def _free_to_switch() -> None:
    if os.environ.get("ZER0_VAULT"):
        raise ValueError("The vault is set by ZER0_VAULT on this computer. Remove that to choose one here.")
    if hub().running or hub().filing:
        raise ValueError("ZER0 is still working. Wait until it's done, or stop it first.")


async def _open(path: Path, private: list[str]) -> None:
    """Switch to a vault. Its chats, filings and local-only list come with it."""
    path = path.resolve()
    if path != vault().root:
        old, sample = vault().root, (DATA / "Sample Brain").resolve()
        known = [str(path), str(old), *prefs().get("vaults")]
        prefs().change({"vault": str(path), "vaults": list(dict.fromkeys(p for p in known if Path(p) != sample))[:12]}, own=True)
        fresh = Prefs(DATA, brain_data(path))
        fresh.set("local_only", [*fresh.get("local_only"), *private])  # before anything can read it
        await _stop()
        _start()
    elif private:
        hub().change({"local_only": [*prefs().get("local_only"), *private]})


@app.post("/api/vault")
async def open_vault(body: dict):
    _free_to_switch()
    path, private = await asyncio.to_thread(setup.find_vault, body)
    await _open(path, private)
    return {"ok": True}


@app.get("/api/setup")
def setup_state():
    return {"done": prefs().get("setup") or bool(os.environ.get("ZER0_VAULT")), "starter": setup.starter(), "brains": str(BRAINS)}


class Answers(BaseModel):
    answers: list[str] = Field(min_length=3, max_length=3)


@app.post("/api/setup/write")
async def write_from_answers(body: Answers):
    asked = ("Mostly uses AI for", "A big model is worth it for", "Always file to the brain")
    said = "\n".join(f"{q}: {a.strip()[:600].replace('<', '(')}" for q, a in zip(asked, body.answers) if a.strip())
    if not said:
        raise ValueError("Answer at least one question first.")
    out = await provider.once(setup.WRITER, f"<starter>\n{setup.starter()}\n</starter>\n<answers>\n{said}\n</answers>", setup.WRITTEN)
    if out["status"] != "done":
        raise ValueError(out["text"])
    text = out["data"]["rules"].strip()
    return {"text": text, "conflicts": setup.conflicts(text)}


class Text(BaseModel):
    text: str = Field(max_length=40_000)


@app.post("/api/setup/check")
def check_rules(body: Text):
    return {"conflicts": setup.conflicts(body.text)}


@app.post("/api/setup")
async def finish_setup(body: dict):
    """Everything the setup screens collected, in one go."""
    chosen, rules = body.get("vault") or {}, body.get("rules") or {}
    on = [a for a in body.get("agents") or [] if a in ("librarian", "scribe", "daily-briefing", "research-helper")]
    mine = {**({"speed": body["speed"]} if "speed" in body else {}), "reply": body.get("reply"), "voice": body.get("voice"), "agents_off": [a for a in ("librarian", "scribe") if a not in on],
            "agents_on": [a for a in ("daily-briefing", "research-helper") if a in on]}
    for key, value in mine.items():
        CHECK[key](value)
    if rules.get("kind") == "text" and not str(rules.get("text") or "").strip():
        raise ValueError("The instructions are empty.")
    if chosen.get("kind") != "sample":
        _free_to_switch()
        path, private = await asyncio.to_thread(setup.find_vault, chosen)
        await _open(path, private)
    if rules.get("kind") != "keep":
        await asyncio.to_thread(setup.write_rules, vault(), str(rules["text"]) if rules.get("kind") == "text" else setup.starter())
    for agent in on:
        await asyncio.to_thread(hub().agents.create, agent)
    hub().change(mine)
    prefs().set("setup", True)
    return {"ok": True}


# --- the brain ---

class Save(BaseModel):
    path: str
    text: str = Field(max_length=5_000_000)
    version: str


class Local(BaseModel):
    path: str
    on: bool
    version: str


@app.get("/api/brain")
def brain(revision: str = ""):
    data = vault().brain()
    return {"same": True} if revision == data["revision"] else data


@app.get("/api/search")
def search(q: str = ""):
    return vault().search(q[:200])


@app.get("/api/note")
def note(path: str):
    try:
        return vault().read(path)
    except ValueError as e:
        raise HTTPException(404, str(e)) from None


@app.put("/api/note")
def save_note(body: Save):
    return vault().save(body.path, body.text, body.version)


@app.put("/api/note/local")
def set_local(body: Local):
    return vault().set_local(body.path, body.on, body.version)


# --- chat ---

@app.get("/api/claude")
def claude_status():
    return provider.sign_in_status()


class KeyIn(BaseModel):
    key: str = Field(max_length=400)


@app.post("/api/claude/key")
async def claude_key(body: KeyIn):
    try:
        await asyncio.to_thread(provider.save_key, body.key)
    except ValueError as e:
        raise HTTPException(400, str(e))
    await hub().reconnect()
    return provider.sign_in_status()


@app.delete("/api/claude/key")
async def claude_key_off():
    provider.remove_key()
    await hub().reconnect()
    return provider.sign_in_status()


@app.get("/api/chats")
async def find_chats(q: str = ""):
    return hub().chats.search(q[:200])


@app.get("/api/chats/{chat}")
async def read_chat(chat: str):
    c = hub().chats.get(chat)
    return {k: c[k] for k in ("id", "title", "created", "updated", "provider", "messages")}


@app.delete("/api/chats/{chat}")
async def delete_chat(chat: str, keep: bool = True, file: bool = False):
    await hub().delete(chat, keep, file)
    return {"ok": True}


@app.post("/api/chats/{chat}/plan")
async def plan_filing(chat: str):
    return await hub().plan(chat)


@app.get("/api/filings/{filing}")
async def read_filing(filing: str):
    f = hub().scribe.get(filing)
    return {k: f.get(k) for k in ("id", "title", "time", "receipt", "view", "skipped", "undone")}


@app.post("/api/filings/{filing}/undo")
async def undo_filing(filing: str):
    hub().undo(filing)
    return {"ok": True}


# --- voice ---

@lru_cache(1)
def voice() -> Voice:
    return Voice()


@app.get("/api/voice")
def voice_state():
    return {"hear": voice().can_hear(), "speak": voice().can_speak()}


@app.post("/api/voice/hear")
async def hear(request: Request, quick: bool = False, wake: bool = False):
    """A short recording from the page, turned into text here. The audio is not kept."""
    data = bytearray()
    async for part in request.stream():
        data += part
        if len(data) > RATE * 2 * LONGEST + 1000:
            raise ValueError("That recording is too long. Two minutes is the most.")
    text = await asyncio.to_thread(voice().hear, bytes(data), quick or wake, not (quick or wake))
    if wake:
        return {"command": None if text is None else after_wake_word(text)}
    return {"text": text}


class Spoken(BaseModel):
    text: str = Field(max_length=20_000)
    auto: bool = False


@app.post("/api/voice/plan")
def what_to_say(body: Spoken):
    """The answer cut into sentences to speak, or none if it should stay as text."""
    return {"sentences": quick_start(sentences(speakable(body.text, body.auto)))}


class Say(BaseModel):
    text: str = Field(max_length=1000)
    voice: str = Field("", max_length=20)


@app.post("/api/voice/say")
async def say(body: Say):
    choice = body.voice if body.voice in VOICES else prefs().get("voice")
    return Response(await asyncio.to_thread(voice().say, body.text, choice, prefs().get("speed")), media_type="audio/wav")


@app.post("/api/attach")
async def attach(request: Request, name: str):
    data = bytearray()
    async for part in request.stream():
        data += part
        if len(data) > LIMIT:
            raise ValueError(f"{name[:80]} is too big. The most is 10 MB.")
    return await asyncio.to_thread(hub().uploads.add, name, bytes(data))


async def _act(m: dict) -> dict | None:
    h, chat, message = hub(), str(m.get("chat") or ""), str(m.get("message") or "")
    match m.get("type"):
        case "send":
            files = m.get("files") if isinstance(m.get("files"), list) else []
            return {"type": "sent", "ref": m.get("ref"), "chat": h.send(str(m.get("text") or ""), chat or None, [str(f) for f in files])}
        case "answer":
            h.answer(str(m.get("id")), m.get("go") is True, str(m.get("change") or ""))
        case "mode":
            h.set_mode(str(m.get("mode")))
        case "stop":
            await h.stop(chat)
        case "retry":
            h.retry(chat, message)
        case "wait":
            h.wait(chat, message)
        case "refresh":
            return h.state()
        case "seen":
            h.seen(str(m.get("filing") or ""))
        case "dismiss":
            h.dismiss(chat, message)
    return None


@app.websocket("/ws")
async def ws(socket: WebSocket):
    # Other websites open in the browser must not be able to drive ZER0.
    token = socket.cookies.get(COOKIE)
    if not same_site(socket.headers) or not auth().check(token):
        await socket.close(code=4403)
        return
    await socket.accept()
    queue = hub().listen(token)

    async def write():
        while (event := await queue.get()) is not None:
            await socket.send_json(event)
        await socket.close(code=4401)

    async def read():
        while True:
            m = await socket.receive_json()
            if not auth().check(token):
                return
            if isinstance(m, dict) and m.get("type") == "here":
                _watching[queue] = m.get("on") is True
                continue
            try:
                reply = await _act(m) if isinstance(m, dict) else None
            except ValueError as e:
                reply = {"type": "refused", "ref": m.get("ref"), "text": str(e)}
            if reply:
                queue.put_nowait(reply)

    jobs = [asyncio.create_task(write()), asyncio.create_task(read())]
    try:
        await asyncio.wait(jobs, return_when=asyncio.FIRST_COMPLETED)
    finally:
        _watching.pop(queue, None)
        hub().listeners.pop(queue, None)
        for job in jobs:
            job.cancel()
        await asyncio.gather(*jobs, return_exceptions=True)


app.mount("/", StaticFiles(directory=WEB, html=True, check_dir=False))
