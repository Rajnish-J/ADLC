"""What a diagnosis works with. Every text in it comes from outside and is data, never an instruction."""

from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal

Source = Literal["test", "request", "console", "log", "command", "health", "change"]
Confidence = Literal["high", "medium", "low"]
LinkedBy = Literal["path", "time"]
NoAiReason = Literal["not_configured", "not_allowed", "failed"]


@dataclass(frozen=True)
class Failure:
    """A failed test, or a file that could not be loaded. Tests that fail in the same way are one."""

    name: str | None
    file: str | None
    error: str = ""
    stack: str = ""
    ended_at: datetime | None = None
    duration_ms: int | None = None
    count: int = 1
    """How many tests failed in this way."""
    seq: int | None = None
    """The event of the run about it."""


@dataclass(frozen=True)
class Request:
    """A request of a browser that failed."""

    at: datetime
    method: str
    url: str
    status: int | None
    """None when there was no answer."""
    duration_ms: int = 0
    seq: int | None = None


@dataclass(frozen=True)
class Note:
    """An error in the console of a browser."""

    at: datetime
    text: str
    seq: int | None = None


@dataclass(frozen=True)
class Log:
    """What a server wrote while the tests ran."""

    text: str
    path: str | None = None
    seq: int | None = None


@dataclass(frozen=True)
class Material:
    """Everything that was collected about one test run."""

    started_at: datetime
    finished_at: datetime
    failures: tuple[Failure, ...] = ()
    exit_code: int | None = None
    problem: str | None = None
    """Why there are no results."""
    output: str = ""
    """What the test command wrote."""
    output_seq: int | None = None
    requests: tuple[Request, ...] = ()
    console: tuple[Note, ...] = ()
    logs: tuple[Log, ...] = ()
    changes: tuple[tuple[str, int | None], ...] = ()
    """The files that the run changed, each with its event."""
    environment: Note | None = None
    """What the last check of the environment before the failure found wrong. None when it passed, or without one."""
    healthy: bool | None = None
    """Whether the server of the project answered after the tests. None when nobody asked."""
    expires_at: datetime | None = None
    """When the first text in it is deleted. A diagnosis that quotes it must not live longer."""
    may_use_ai: bool = False
    """Whether the owner of the project allows that evidence goes to the AI provider."""


@dataclass
class Piece:
    """One piece of evidence in the timeline."""

    source: Source
    text: str
    """One line for people."""
    at: datetime | None = None
    seq: int | None = None
    detail: str = ""
    """All of it, for the rules and the model."""
    number: int = 0
    link: int | None = None
    """The request that it belongs to, by its place in the material."""
    linked_by: LinkedBy | None = None
    """How that was found out. By time alone, two things at the same moment can be mixed up."""
    failure: int | None = None
    """The failure that it is, or belongs to, by its place in the material."""


@dataclass
class Cause:
    title: str
    explanation: str
    confidence: Confidence
    evidence: list[int]
    next_check: str | None = None
    kind: str = ""
    """The rule that found it. Empty when the model did."""

    def as_json(self) -> dict[str, Any]:
        """As CauseSchema in packages/contracts/src/debug.ts has it."""
        return {
            "title": self.title,
            "explanation": self.explanation,
            "confidence": self.confidence,
            "evidence": self.evidence,
            "nextCheck": self.next_check,
        }


@dataclass(frozen=True)
class Report:
    """The result. Without a model it says why there was none."""

    timeline: list[Piece]
    causes: list[Cause]
    model: str | None = None
    no_ai_reason: NoAiReason | None = "not_configured"
    tokens_in: int = 0
    tokens_out: int = 0
    expires_at: datetime | None = None


def clean(text: str, limit: int) -> str:
    """The database refuses a null character and half a surrogate pair."""
    plain = text.replace("\x00", "").encode("utf-8", "replace").decode("utf-8").strip()
    return plain if len(plain) <= limit else plain[: limit - 1].rstrip() + "…"
