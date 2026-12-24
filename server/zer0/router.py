"""Picks the model and effort, and handles "switch to ..." commands. Plain code, no AI."""
import re

EFFORT = {"haiku": "low", "sonnet": "medium", "opus": "high"}
NAMED = re.compile(r"\b(?:use|using|with|ask|try|on|via)\s+(?:claude\s+)?(haiku|sonnet|opus|fable)\b", re.I)
SWITCH = re.compile(r"^\W*(?:(?:hey|ok|okay)\s+)?(?:zero\W+)?(?:please\s+)?switch\s+(?:back\s+)?to\s+(?:claude\s+)?"
                    r"(claude|haiku|sonnet|opus|fable|auto(?:matic)?|chat\s?gpt|gemini|qwen|grok)\W*$", re.I)
TASK = re.compile(r"^\W*(?:(?:hey|ok|okay)\s+)?(?:zero\W+)?(?:please\s+|can you\s+|could you\s+|help me\s+(?:to\s+)?)*"
                  r"(add|archive|build|change|clean|combine|configure|create|debug|deploy|design|draft|fix|install|make|merge|move|"
                  r"organi[sz]e|plan|prepare|rename|review|set up|sort|summari[sz]e|tidy|update|write)\b", re.I)
WRITING = re.compile(r"\b(analy[sz]e|compare|design|draft|essay|explain (?:in detail|more)|outline|plan|proposal|research|review|"
                     r"rewrite|summari[sz]e|write)\b", re.I)
CODE = re.compile(r"```|\b(bash|code|compile|css|docker(?:file)?|function|javascript|powershell|python|regex|script|sql|stack ?trace|"
                  r"traceback|typescript|yaml)\b", re.I)
HARD = re.compile(r"```|\b(algorithm|architecture|deadlock|debug|memory leak|optimi[sz]e|race condition|refactor|stack ?trace|traceback)\b", re.I)
DEEP = re.compile(r"\bthink (?:hard|harder|deeply|carefully)\b", re.I)


INGEST = re.compile(r"^\W*(?:(?:hey|ok|okay)\s+)?(?:zero\W+)?(?:please\s+)?(?:ingest|file)\s+(?:this|that|it)(?:\s+(?:chat|conversation))?(?:\s+(?:now|please))*\W*$", re.I)


def is_ingest(text: str) -> bool:
    return bool(INGEST.match(text))


def is_task(text: str) -> bool:
    return bool(TASK.match(text))


def named(text: str) -> str | None:
    m = NAMED.search(text)
    return m[1].lower() if m else None


def command(text: str) -> str | None:
    """The target of a bare "switch to ..." message, or None."""
    m = SWITCH.match(text.strip())
    return re.sub(r"\s", "", m[1].lower()).replace("automatic", "auto") if m else None


def smaller(model: str) -> str:
    order = list(EFFORT)
    return order[max(0, order.index(model) - 1)]


def smallest(never: list[str] = ()) -> str:
    return next((m for m in EFFORT if m not in never), "haiku")


def pick(text: str, files: int = 0, fixed: str | None = None, before: str | None = None, never: list[str] = ()) -> tuple[str, str]:
    """Smallest for quick questions, middle for writing, planning and files, biggest for hard code or when asked."""
    count, asked = len(text.split()), named(text)
    if asked in EFFORT:
        model = asked
    elif fixed in EFFORT:
        model = fixed
    elif DEEP.search(text) or (HARD.search(text) and CODE.search(text)):
        model = "opus"
    elif files or count > 25 or is_task(text) or WRITING.search(text) or CODE.search(text):
        model = "sonnet"
    else:
        model = "haiku"
        if before in EFFORT and count < 8:
            model = before  # "yes, do that" needs the model that knows what "that" is
    if model in never and model not in (asked, fixed):
        order = list(EFFORT)
        i = order.index(model)
        model = next(m for m in order[:i][::-1] + order[i + 1:] if m not in never)
    return model, EFFORT[model]
