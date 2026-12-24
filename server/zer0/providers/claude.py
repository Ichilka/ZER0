"""Claude through unmodified Claude Code, with the user's own Anthropic API key."""
import asyncio
import inspect
import json
import os
import re
import time
import urllib.error
import urllib.request
import warnings
from collections.abc import Awaitable, Callable
from pathlib import Path

import claude_agent_sdk as sdk

from ..config import CLAUDE_HOME, CTID, DATA, SERVICE
from ..gate import READ, Gate
from ..research import public_address
from ..tools import Toolbox

plan = None  # ZER0 connects with an API key only

# Read-only tools are meant to skip the callback.
warnings.filterwarnings("ignore", category=sdk.CanUseToolShadowedWarning)

NAME = "Claude"
HOST = "api.anthropic.com"  # checked to tell "offline" from "Claude is down"
PREFIX = "mcp__zer0__"
TRIES = 3
KEY_FILE = DATA / "claude-key"
ENV = {
    "CLAUDE_CONFIG_DIR": str(CLAUDE_HOME), "CLAUDE_CODE_MAX_RETRIES": str(TRIES - 1), "API_TIMEOUT_MS": "90000",
    "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1", "CLAUDE_CODE_DISABLE_AUTO_MEMORY": "1",
}
OFFLINE = re.compile(r"ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|unable to connect|connection (?:refused|error|reset)|"
                     r"fetch failed|network|timed? ?out", re.I)


def cli_path() -> Path:
    folder = Path(sdk.__file__).parent / "_bundled"
    return next(p for p in (folder / "claude.exe", folder / "claude") if p.exists())


def api_key() -> str:
    """ZER0_API_KEY, else the key saved from Settings. Never sent back to a page."""
    if key := os.environ.get("ZER0_API_KEY", "").strip():
        return key
    try:
        return KEY_FILE.read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def _env() -> dict:
    key = api_key()
    return {**ENV, "ANTHROPIC_API_KEY": key} if key else dict(ENV)


def missing() -> bool:
    """Nothing to reach Claude with."""
    return not api_key() and plan is None


def sign_in_status() -> dict:
    here = {"server": SERVICE, "ctid": CTID}
    if key := api_key():
        return {**here, "mode": "api", "signedIn": True, "keyEnd": key[-4:], "fromEnv": bool(os.environ.get("ZER0_API_KEY"))}
    if plan:
        return {**here, "mode": "plan", **plan.sign_in_status(cli_path())}
    return {**here, "mode": "api", "signedIn": False}


def check_key(key: str) -> None:
    """Asks Anthropic for its model list, which costs nothing."""
    request = urllib.request.Request(f"https://{HOST}/v1/models?limit=1", headers={"x-api-key": key, "anthropic-version": "2023-06-01"})
    try:
        with urllib.request.urlopen(request, timeout=20):
            pass
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            raise ValueError("Anthropic didn't accept that key. Copy it again from the Claude Console.") from None
        if e.code != 429:  # busy or limited, but the key was read
            raise ValueError(f"Anthropic answered with error {e.code}. Try again.") from None
    except OSError:
        raise ValueError("ZER0 couldn't reach Anthropic to check the key.") from None


def save_key(key: str) -> None:
    key = key.strip()
    if not re.fullmatch(r"sk-ant-[A-Za-z0-9_-]{20,300}", key):
        raise ValueError("An Anthropic API key starts with sk-ant-.")
    check_key(key)
    DATA.mkdir(parents=True, exist_ok=True)
    KEY_FILE.unlink(missing_ok=True)
    with os.fdopen(os.open(KEY_FILE, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as f:
        f.write(key)


def remove_key() -> None:
    KEY_FILE.unlink(missing_ok=True)


def _month() -> str:
    return time.strftime("%Y-%m")


def spent(usd: float = 0.0) -> float:
    """Adds to this month's estimate and returns it. Only an API key is billed per use."""
    path = DATA / "spend.json"
    try:
        months = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        months = {}
    total = months.get(_month(), 0.0) + max(0.0, usd)
    if usd > 0:
        DATA.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({**months, _month(): total}), encoding="utf-8")
    return total


def explain(status: int | None, text: str) -> tuple[str, str]:
    """(kind, plain words) for a failed answer."""
    if re.search(r"credit balance", text, re.I):
        return "other", "Your Anthropic account is out of credit. Add some under Billing in the Claude Console."
    if status in (401, 403) or re.search(r"not logged in|/login|authenticat|oauth|api.?key", text, re.I):
        return "signin", _by_plan("signin") or "Anthropic didn't accept the API key, or there isn't one. Add it in Settings › Providers."
    if status == 429 or re.search(r"(usage|session|weekly|5-hour|rate) limit|limit reached|hit your .*limit", text, re.I):
        return "limit", _by_plan("limit") or "Your API key's rate limit is reached for now."
    if status == 529 or re.search(r"overloaded", text, re.I):
        return "busy", "Anthropic says it's overloaded right now (error 529)."
    if status and status >= 500:
        return "busy", f"Anthropic had a problem on its side (error {status})."
    if status is None and OFFLINE.search(text):
        return "offline", "ZER0 couldn't reach Anthropic."
    if re.search(r"no conversation found", text, re.I):
        return "lost", "Claude no longer has this conversation."
    return "other", text.strip()[:500] or "Claude stopped without saying why."


def _by_plan(kind: str) -> str:
    return plan.explain(kind) if plan and not api_key() else ""


def _limits(data: dict) -> dict:
    limits = data.get("rate_limits") or {}
    return {"plan": data.get("subscription_type"), "limits": {
        k: {"percent": v.get("utilization"), "resets": v.get("resets_at")}
        for k in ("five_hour", "seven_day") if (v := limits.get(k))}}


async def _usage(client) -> dict | None:
    """Plan limits. The Python SDK has no public call for this yet, so it uses the
    same control request as the TypeScript SDK. A failure only hides the meter."""
    if api_key():
        return {"plan": "api", "limits": {}, "spent": spent()}
    try:
        async with asyncio.timeout(10):
            return _limits(await client._query._send_control_request({"subtype": "get_usage", "skip_behaviors": True}))
    except Exception:
        return None


def _workdir() -> Path:
    folder = DATA / "claude-workdir"  # empty: Claude Code never sees the vault folder
    folder.mkdir(parents=True, exist_ok=True)
    return folder


async def usage_now() -> dict | None:
    """The plan's limits, or this month's cost, without sending a prompt."""
    if missing():
        return None
    if api_key():
        return await _usage(None)
    client = sdk.ClaudeSDKClient(sdk.ClaudeAgentOptions(
        cwd=_workdir(), cli_path=cli_path(), tools=[], setting_sources=[], strict_mcp_config=True, env=_env()))
    try:
        await client.connect()
        return await _usage(client)
    except Exception:
        return None
    finally:
        await client.disconnect()


async def once(system: str, prompt: str, schema: dict, model: str = "haiku", effort: str = "low") -> dict:
    """One question with a structured answer, no tools, and no conversation kept."""
    out = {"status": "error", "kind": "other", "text": "", "data": None, "tokens": 0, "usage": None}
    client, session = sdk.ClaudeSDKClient(sdk.ClaudeAgentOptions(
        model=model, effort=effort, system_prompt=system, cwd=_workdir(), cli_path=cli_path(), tools=[], setting_sources=[],
        strict_mcp_config=True, env=_env(), output_format={"type": "json_schema", "schema": schema})), None
    if missing():
        out["kind"], out["text"] = explain(401, "")
        return out
    try:
        async with asyncio.timeout(180):
            await client.connect()
            await client.query(prompt)
            async for m in client.receive_response():
                if isinstance(m, sdk.ResultMessage):
                    session = m.session_id
                    _count(m)
                    out["tokens"] = sum(u.get(k) or 0 for u in (m.model_usage or {}).values()
                                        for k in ("inputTokens", "outputTokens", "cacheReadInputTokens", "cacheCreationInputTokens"))
                    if m.is_error or not isinstance(m.structured_output, dict):
                        out["kind"], out["text"] = explain(m.api_error_status, m.result or "; ".join(m.errors or []) or "Claude's answer wasn't usable.")
                    else:
                        out["status"], out["data"] = "done", m.structured_output
            out["usage"] = await _usage(client)
    except Exception as e:
        out["status"] = "error"
        out["kind"], out["text"] = explain(None, str(e) or type(e).__name__)
    finally:
        await client.disconnect()
        forget(session)
    return out


async def research(system: str, question: str, model: str = "sonnet") -> dict:
    """A separate Claude with the web and nothing else: no notes, no chat, no ZER0 tools."""
    async def allow(tool: str, args: dict, _context):
        if tool == "WebSearch" or (tool == "WebFetch" and await asyncio.to_thread(public_address, args.get("url", ""))):
            return sdk.PermissionResultAllow()
        return sdk.PermissionResultDeny(message="Only public web pages may be opened.")

    out = {"status": "error", "text": "", "usage": None}
    client, session = sdk.ClaudeSDKClient(sdk.ClaudeAgentOptions(
        model=model, effort="low", system_prompt=system, cwd=_workdir(), cli_path=cli_path(), tools=["WebSearch", "WebFetch"],
        setting_sources=[], strict_mcp_config=True, permission_mode="default", can_use_tool=allow, max_turns=16, env=_env())), None

    async def ask():
        yield {"type": "user", "message": {"role": "user", "content": question}, "parent_tool_use_id": None}
    if missing():
        out["text"] = explain(401, "")[1]
        return out
    try:
        async with asyncio.timeout(240):
            await client.connect()
            await client.query(ask())
            async for m in client.receive_response():
                if isinstance(m, sdk.ResultMessage):
                    session = m.session_id
                    _count(m)
                    if m.is_error or not m.result:
                        out["text"] = explain(m.api_error_status, m.result or "; ".join(m.errors or []) or "No answer came back.")[1]
                    else:
                        out["status"], out["text"] = "done", m.result
            out["usage"] = await _usage(client)
    except Exception as e:
        out["text"] = explain(None, str(e) or type(e).__name__)[1]
    finally:
        await client.disconnect()
        forget(session)
    return out


def _count(result, before: float = 0.0) -> float:
    """Claude Code reports the running total for one start of it."""
    total = getattr(result, "total_cost_usd", None) or 0.0
    if api_key():
        spent(total - before if total >= before else total)
    return total


def forget(session: str | None) -> None:
    """Delete Claude Code's own copy of a conversation."""
    if session and re.fullmatch(r"[0-9a-fA-F-]{36}", session):
        for file in (CLAUDE_HOME / "projects").glob(f"*/{session}.jsonl"):
            file.unlink(missing_ok=True)


class ClaudeSession:
    """One conversation with Claude. `turn` returns one clear outcome and never raises."""

    def __init__(self, toolbox: Toolbox, gate: Gate, system: str, session: str | None = None, client_factory=sdk.ClaudeSDKClient):
        self.toolbox, self.gate, self.system, self.session = toolbox, gate, system, session
        self._factory, self._client = client_factory, None
        self._route: tuple[str, str] | None = None
        self._stopping, self._change = False, ""
        self._cost = 0.0
        self._idle = asyncio.Event()
        self._idle.set()

    def _tools(self):
        def text(value: str, error: bool = False) -> dict:
            return {"content": [{"type": "text", "text": value}], "is_error": error}

        def guarded(t):
            async def handler(args):
                try:
                    self.gate.redeem(t.name, args)
                    self.toolbox.steps += 1
                    if inspect.iscoroutinefunction(t.run):
                        return text(await t.run(args))
                    return text(await asyncio.to_thread(t.run, args))
                except (PermissionError, ValueError, KeyError, OSError) as e:
                    return text(str(e), True)
            return handler

        return [sdk.tool(t.name, t.about, t.schema)(guarded(t)) for t in self.toolbox.tools.values()]

    async def _permission(self, tool: str, args: dict, _context):
        name = tool.removeprefix(PREFIX) if tool.startswith(PREFIX) else ""
        known = self.toolbox.tools.get(name)
        go, reason = await self.gate.request(name, args, known.describe(args) if known else name)
        return sdk.PermissionResultAllow() if go else sdk.PermissionResultDeny(message=reason, interrupt=bool(self._change))

    def options(self, model: str = "haiku", effort: str = "low") -> sdk.ClaudeAgentOptions:
        return sdk.ClaudeAgentOptions(
            model=model, effort=effort, resume=self.session, system_prompt=self.system, cwd=_workdir(), cli_path=cli_path(),
            tools=[], setting_sources=[], strict_mcp_config=True, permission_mode="default",
            mcp_servers={"zer0": sdk.create_sdk_mcp_server("zer0", tools=self._tools())},
            allowed_tools=[PREFIX + t.name for t in self.toolbox.tools.values() if t.risk == READ],
            can_use_tool=self._permission, include_partial_messages=True, env=_env(),
        )

    def change(self, card: str, text: str) -> None:
        """A change ends the turn and is then sent as the user's own message: Claude
        rightly ignores instructions that arrive inside a tool result."""
        self._change = text
        if not self.gate.answer(card, False):
            self._change = ""

    async def turn(self, content: list[dict], model: str, effort: str, emit: Callable[[dict], Awaitable[None]]) -> dict:
        self._stopping, self._change = False, ""
        self._idle.clear()
        out = {"status": "error", "tries": 1, "seconds": 0.0, "models": [], "usage": None, "kind": "other", "text": ""}
        if self._factory is sdk.ClaudeSDKClient and missing():
            out["kind"], out["text"] = explain(401, "")
            self._idle.set()
            return out
        try:
            if self._client is None or self._route != (model, effort):
                await self.close()  # effort is fixed when Claude Code starts, so it resumes the chat with the new one
                client = self._factory(self.options(model, effort))
                self._client, self._cost = client, 0.0
                await client.connect()
                self._route = (model, effort)
            while content and not self._stopping:
                await self._client.query(self._stream(content))
                result = None
                async for m in self._client.receive_response():
                    result = await self._handle(m, emit, out) or result
                content, change = [], self._change
                self._change = ""
                if result is not None:
                    self.session = result.session_id or self.session
                    self._cost = _count(result, self._cost)
                    out["seconds"] += result.duration_ms / 1000
                    out["models"] = sorted(set(out["models"]) | set(result.model_usage or {}))
                    if change and not self._stopping:
                        content = [{"type": "text", "text": f"Change that: {change}"}]
                        await emit({"type": "changed", "text": change})
                    elif result.is_error:
                        out["kind"], out["text"] = explain(result.api_error_status, result.result or "; ".join(result.errors or []))
                    else:
                        out["status"] = "done"
                elif not self._stopping:
                    out["text"] = "Claude Code closed before it finished."
        except Exception as e:
            out["status"] = "error"
            out["kind"], out["text"] = explain(None, str(e) or type(e).__name__)
            await self.close()
        finally:
            self._idle.set()
        if self._stopping:
            out["status"] = "stopped"
        if self._client:
            out["usage"] = await _usage(self._client)
        return out

    @staticmethod
    async def _stream(content: list[dict]):
        yield {"type": "user", "message": {"role": "user", "content": content}, "parent_tool_use_id": None}

    async def _handle(self, m, emit, out: dict):
        if isinstance(m, sdk.StreamEvent):
            event = m.event
            if event.get("type") == "content_block_start" and event.get("content_block", {}).get("type") == "text":
                await emit({"type": "block"})
            elif (delta := event.get("delta", {})).get("type") == "text_delta":
                await emit({"type": "text", "text": delta["text"]})
        elif isinstance(m, sdk.AssistantMessage):
            for block in m.content:
                if isinstance(block, sdk.ToolUseBlock) and (tool := self.toolbox.tools.get(block.name.removeprefix(PREFIX))):
                    await emit({"type": "doing", "text": tool.doing})
        elif isinstance(m, sdk.ResultMessage):
            return m
        elif isinstance(m, sdk.SystemMessage) and m.subtype == "api_retry":
            out["tries"] = min(TRIES, int(m.data.get("attempt") or 1) + 1)
            await emit({"type": "doing", "text": f"Claude isn't answering. Try {out['tries']} of {TRIES}"})
        return None

    async def stop(self) -> None:
        if self._idle.is_set():
            return
        self._stopping, self._change = True, ""
        self.gate.cancel_all()
        client = self._client
        try:
            async with asyncio.timeout(8):
                if client and self._route:
                    await client.interrupt()
                await self._idle.wait()
        except Exception:  # it didn't listen: end the program instead
            await self.close()

    async def close(self) -> None:
        client, self._client, self._route = self._client, None, None
        if client:
            await client.disconnect()
