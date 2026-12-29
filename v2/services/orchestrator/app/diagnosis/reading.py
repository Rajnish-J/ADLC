"""Reads the texts of a failure: the lines of a log with their times, and the places of a stack trace."""

import json
import re
from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta, timezone
from typing import Any

LINE_MAX = 2_000
DETAIL_MAX = 4_000

_ISO = r"(?P<date>\d{4}-\d\d-\d\d)[T ](?P<time>\d\d:\d\d:\d\d(?:[.,]\d{1,9})?)[ ]?(?P<zone>Z|UTC|[+-]\d\d:?\d\d)?"
STAMP = re.compile(rf"^\W{{0,3}}(?:{_ISO})(?=\W|$)[ \t\]),|:-]{{0,3}}")
STAMP_INSIDE = re.compile(rf"^.{{0,40}}?(?:{_ISO})(?=\W|$)")
CLOCK = re.compile(r"^.{0,20}?(?<![\d:])(?P<time>\d\d:\d\d:\d\d(?:[.,]\d{1,9})?)(?![\d:])")
WEB_SERVER = re.compile(r"\[(\d\d)/([A-Z][a-z]{2})/(\d{4}):(\d\d:\d\d:\d\d) ([+-]\d{4})\]")
MONTHS = {name: at for at, name in enumerate("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(), 1)}

ERROR = re.compile(
    r"(?i)(?<!no )(?<!0 )(?<!without )\b(?:\w*error|\w*exception|fatal|fail(?:ed|ure|s)?|panic|critical|refused|"
    r"time(?:d )?out|denied|cannot|can't|unable|traceback|unhandled|uncaught|not found|does not exist|missing|"
    r"already in use|invalid|is required|must be set|unauthorized|forbidden|expired)\b"
)
SERVER_ERROR = re.compile(r"(?<![\d.:])5\d\d(?![\d.:])")
CONTINUED = re.compile(r"^(?:\s+\S|Traceback |Caused by|During handling|The above exception|\}|\]|\))")


@dataclass(frozen=True)
class Line:
    """One entry of a log. Its text can have more lines, for example a stack trace."""

    text: str
    at: datetime | None
    is_naive: bool = False
    """The log did not say in which time zone its clock is."""
    is_error: bool = False


def _moment(date: str, time: str, zone: str | None) -> tuple[datetime, bool] | None:
    try:
        found = datetime.fromisoformat(f"{date}T{time.replace(',', '.')}")
        if not zone:
            return found.replace(tzinfo=UTC), True
        if zone in ("Z", "UTC"):
            return found.replace(tzinfo=UTC), False
        digits = zone.replace(":", "")
        offset = timedelta(hours=int(digits[1:3]), minutes=int(digits[3:5]))
        return found.replace(tzinfo=timezone(-offset if zone[0] == "-" else offset)).astimezone(UTC), False
    except (ValueError, OverflowError):
        return None


def _from_json(line: str) -> tuple[str, tuple[datetime, bool] | None, bool] | None:
    """Many servers write one JSON object for each entry."""
    if not line.startswith("{"):
        return None
    try:
        entry: Any = json.loads(line)
    except (ValueError, RecursionError):
        return None
    if not isinstance(entry, dict):
        return None
    message = next((entry[key] for key in ("msg", "message", "event") if isinstance(entry.get(key), str)), "")
    problem = entry.get("err") or entry.get("error") or entry.get("exception")
    if isinstance(problem, dict):
        known = (problem.get("stack"), problem.get("message"))
        problem = next((value for value in known if isinstance(value, str)), None)
    parts = [part for part in (message, problem) if isinstance(part, str) and part]
    request, response = entry.get("req"), entry.get("res")
    if isinstance(request, dict) and isinstance(request.get("url"), str):
        status = response.get("statusCode") if isinstance(response, dict) else None
        parts.append(f"{request.get('method', '')} {request['url']} {status or ''}".strip())
    level = entry.get("level", entry.get("severity"))
    if isinstance(level, int) and not isinstance(level, bool):
        is_error = level >= 50
    else:
        is_error = str(level).lower() in ("error", "fatal", "critical")
    moment = None
    for key in ("time", "timestamp", "ts", "@timestamp"):
        value = entry.get(key)
        if isinstance(value, str) and (found := STAMP_INSIDE.match(value)):
            moment = _moment(found["date"], found["time"], found["zone"])
        elif isinstance(value, int | float) and not isinstance(value, bool) and value > 1e9:
            try:
                moment = datetime.fromtimestamp(value / 1000 if value > 1e11 else value, UTC), False
            except (ValueError, OverflowError, OSError):
                moment = None
        if moment:
            break
    return "\n".join(parts) or line, moment, is_error


def _entry(line: str, day: datetime) -> Line:
    """A line with its time, when it says one. The time in front of it is taken off."""
    moment = None
    text = line
    # The extension writes its own time in front of the lines of a server, which can have one as well.
    if found := STAMP.match(text):
        moment = _moment(found["date"], found["time"], found["zone"])
        text = text[found.end() :] if moment else text
    if parsed := _from_json(text.strip()):
        said, own, is_error = parsed
        at, is_naive = moment or own or (None, False)
        return Line(said, at, is_naive, is_error or bool(ERROR.search(said)))
    if moment is None:
        if (found := WEB_SERVER.search(text)) and found[2] in MONTHS:
            moment = _moment(f"{found[3]}-{MONTHS[found[2]]:02}-{found[1]}", found[4], found[5])
        elif found := STAMP_INSIDE.match(text):
            moment = _moment(found["date"], found["time"], found["zone"])
        elif found := CLOCK.match(text):
            moment = _moment(f"{day:%Y-%m-%d}", found["time"], None)
    at, is_naive = moment or (None, False)
    return Line(text.strip(), at, is_naive, bool(ERROR.search(text) or SERVER_ERROR.search(text)))


def log_lines(text: str, started_at: datetime, finished_at: datetime) -> list[Line]:
    """The entries of a log, in their order. A stack trace belongs to the line before it."""
    entries: list[Line] = []
    for raw in text.splitlines():
        line = raw[:LINE_MAX]
        if not line.strip():
            continue
        entry = _entry(line, finished_at)
        # With the time of the extension in front, only what follows it shows that a line goes on.
        rest = STAMP.sub("", line, count=1) if STAMP.match(line) else line
        last = entries[-1] if entries else None
        # Between lines with a time, one without belongs to the line before.
        if last and (CONTINUED.match(rest) or (entry.at is None and last.at is not None)):
            joined = f"{last.text}\n{rest.rstrip()}"[:DETAIL_MAX]
            entries[-1] = replace(last, text=joined, is_error=last.is_error or entry.is_error)
        else:
            entries.append(entry)
    return _in_one_zone(entries, started_at, finished_at)


def _in_one_zone(entries: list[Line], started_at: datetime, finished_at: datetime) -> list[Line]:
    """Puts a clock without a time zone right. The lines were written during the tests, so the whole quarters of an
    hour between the clocks are the zone."""
    naive = [entry.at for entry in entries if entry.at and entry.is_naive]
    if not naive:
        return entries
    middle = started_at + (finished_at - started_at) / 2
    quarter = timedelta(minutes=15)
    shift = round((middle - sorted(naive)[len(naive) // 2]) / quarter) * quarter
    return [replace(entry, at=entry.at + shift) if entry.at and entry.is_naive else entry for entry in entries]


@dataclass(frozen=True)
class Frame:
    path: str
    line: int
    code: str | None
    """The function, when the trace names it."""


_JS = re.compile(
    r"^[ \t]*(?:at|❯)[ \t]+(?:async[ \t]+)?(?:([^\s()][^()\n]{0,200}?)[ \t]+)?\(?((?:file://)?[^\s()]+):(\d+):\d+\)?$"
)
_PYTEST = re.compile(r"^((?:[A-Za-z]:)?[^\s:]+\.pyi?):(\d+): (?:in ([^\n]{1,200})|\w[\w.]*)$")
_PYTHON = re.compile(r'^\s*File "([^"\n]{1,500})", line (\d+)(?:, in (.{1,200}))?$')
_FOREIGN = re.compile(r"(^|/)(node_modules|site-packages|dist-packages|\.venv|\.yarn)/|^node:|^<|(^|/)lib/python\d")


def frames_of(stack: str) -> list[Frame]:
    """The places that lie in the project, the one where it failed first. As `framesOf` in packages/core does it."""
    frames: list[Frame] = []
    is_python = False
    for line in stack.splitlines():
        if len(line) > LINE_MAX:
            continue
        found = _JS.match(line)
        if found:
            code, path, at = found[1], found[2], found[3]
        elif found := _PYTEST.match(line) or _PYTHON.match(line):
            path, at, code = found[1], found[2], found[3]
            is_python = True
        else:
            continue
        path = re.sub(r"^file://(?=/)", "", path).replace("\\", "/").removeprefix("./")
        if not _FOREIGN.search(path):
            frames.append(Frame(path, int(at), code))
    # Python writes the call first and the place where it failed last.
    return frames[::-1] if is_python else frames


def same_file(one: str, other: str) -> bool:
    """Whether two paths can be the same file, when one of them is not from the folder of the project."""
    a, b = one.replace("\\", "/").strip("/"), other.replace("\\", "/").strip("/")
    return a == b or a.endswith(f"/{b}") or b.endswith(f"/{a}")


def headline(text: str) -> str:
    """The line of an entry that says what went wrong. Python writes it below the trace."""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if any(line.startswith("Traceback ") for line in lines):
        return lines[-1]
    return next((line for line in lines if ERROR.search(line)), lines[0] if lines else "")


def first_line(text: str, limit: int = 200) -> str:
    """The first line that says something."""
    line = next((line.strip() for line in text.splitlines() if line.strip()), "")
    return line if len(line) <= limit else line[: limit - 1] + "…"


def median(values: Sequence[timedelta]) -> timedelta:
    return sorted(values)[len(values) // 2]
