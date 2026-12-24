"""Ask first / Auto. Enforced in code, so no model can skip it."""
import asyncio
import json
import uuid
from collections import Counter
from collections.abc import Awaitable, Callable

READ = "read"      # runs freely
CHANGE = "change"  # asks in Ask first, runs in Auto
ALWAYS = "always"  # sending, buying, deleting: always asks


def _key(tool: str, args: dict) -> str:
    return tool + json.dumps(args, sort_keys=True)


class Gate:
    def __init__(self, risks: dict[str, str], ask: Callable[[dict], Awaitable[None]],
                 closed: Callable[[str], object] = lambda card: None):
        self.mode = "ask"
        self._risks = risks
        self._ask, self._closed = ask, closed
        self._waiting: dict[str, asyncio.Future] = {}
        self._granted: Counter[str] = Counter()

    async def request(self, tool: str, args: dict, summary: str) -> tuple[bool, str]:
        risk = self._risks.get(tool)
        if risk is None:
            return False, "ZER0 does not allow this tool."
        if risk == ALWAYS or (risk == CHANGE and self.mode != "auto"):
            card, future = uuid.uuid4().hex, asyncio.get_running_loop().create_future()
            self._waiting[card] = future
            try:
                await self._ask({"id": card, "text": summary})
                go, reason = await future
            finally:
                self._waiting.pop(card, None)
                self._closed(card)
            if not go:
                return False, reason
        self._granted[_key(tool, args)] += 1
        return True, ""

    def answer(self, card: str, go: bool) -> bool:
        future = self._waiting.get(card)
        if future is None or future.done():
            return False
        future.set_result((go, "" if go else "The user cancelled this. Do not retry it."))
        return True

    def cancel_all(self) -> None:
        for card in list(self._waiting):
            self.answer(card, False)
        self._granted.clear()

    def redeem(self, tool: str, args: dict) -> None:
        """Called by the tool itself. One approval allows exactly one run with the same input."""
        if self._risks.get(tool) == READ:
            return
        key = _key(tool, args)
        if self._granted[key] < 1:
            raise PermissionError("Not approved")
        self._granted[key] -= 1
