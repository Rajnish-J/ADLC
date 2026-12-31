"""Puts the evidence of a failure in the order of time, and connects what belongs together.

Connecting is by rules only: the path of a request in a line of a log, then the moment, then the files that the run
changed. The clocks of two programs on one computer can differ a little, so a log is moved to where its lines fit.
"""

import re
from datetime import datetime, timedelta
from urllib.parse import urlsplit

from app.diagnosis.model import Failure, LinkedBy, Material, Piece, Request, clean
from app.diagnosis.reading import Line, first_line, frames_of, headline, log_lines, median, same_file

PIECES_MAX = 40
"""More than a person reads. The closest to the failure stay."""
TEXT_MAX = 300
DETAIL_MAX = 4_000
AROUND = timedelta(milliseconds=500)
"""How far outside a request a line of a log can still belong to it."""
ENVIRONMENT = "The environment was not ready"
"""How the piece about a check of the environment begins."""
SKEW_MAX = timedelta(seconds=10)
"""How much two clocks on one computer can differ. More is another moment, not another clock."""


def build_timeline(material: Material) -> list[Piece]:
    """Everything that matters, connected and in order. What has no time comes last."""
    pieces = [*_failures(material), *_requests(material), *_console(material)]
    for log in material.logs:
        lines = log_lines(log.text, material.started_at, material.finished_at)
        pieces += _log_pieces(lines, material, log.path, log.seq)
    pieces += _others(material)
    return _in_order(pieces, material)


def _failed_text(failure: Failure) -> str:
    what = f"{failure.name} failed" if failure.name else f"{failure.file or 'A test file'} could not be loaded"
    more = f" (and {failure.count - 1} more in the same way)" if failure.count > 1 else ""
    why = first_line(failure.error)
    return f"{what}{more}: {why}" if why else f"{what}{more}"


def _ends(text: str) -> str:
    """The start and the end say more than the middle."""
    half = DETAIL_MAX // 2
    return text if len(text) <= DETAIL_MAX else f"{text[:half]}\n…\n{text[-half:]}"


def _failures(material: Material) -> list[Piece]:
    return [
        Piece(
            "test",
            _failed_text(failure),
            failure.ended_at,
            failure.seq,
            _ends(f"{failure.error}\n{failure.stack}".strip()),
            failure=at,
        )
        for at, failure in enumerate(material.failures)
    ]


def path_of(url: str) -> str:
    try:
        return urlsplit(url).path or "/"
    except ValueError:
        return url


def _requests(material: Material) -> list[Piece]:
    pieces = []
    for at, request in enumerate(material.requests):
        path = path_of(request.url)
        failure = _during(material, request.at)
        end = request.at + timedelta(milliseconds=request.duration_ms)
        answer = "got no answer" if request.status is None else f"answered {request.status}"
        detail = f"{request.method} {request.url} {answer}"
        if request.duration_ms >= 1_000:
            sent = f"{request.method} {path} was sent"
            pieces.append(Piece("request", sent, request.at, request.seq, detail, link=at, failure=failure))
            text = f"{request.method} {path} {answer} after {request.duration_ms / 1000:.1f} seconds"
        else:
            text = f"{request.method} {path} {answer}"
        pieces.append(Piece("request", text, end, request.seq, detail, link=at, failure=failure))
    return pieces


def _during(material: Material, at: datetime) -> int | None:
    """The failed test that ran at that moment. None when several did, or when it is not known."""
    found = []
    for place, failure in enumerate(material.failures):
        if failure.ended_at is None or failure.duration_ms is None:
            continue
        start = failure.ended_at - timedelta(milliseconds=failure.duration_ms)
        if start - AROUND <= at <= failure.ended_at + AROUND:
            found.append(place)
    return found[0] if len(found) == 1 else None


def _console(material: Material) -> list[Piece]:
    pieces = []
    for note in material.console:
        link = _named(note.text, note.at, material.requests)
        text = f"browser: {first_line(note.text)}"
        piece = Piece(
            "console", text, note.at, note.seq, _ends(note.text), link=link, failure=_during(material, note.at)
        )
        piece.linked_by = "path" if link is not None else None
        pieces.append(piece)
    return pieces


def _names(text: str, request: Request) -> bool:
    path = path_of(request.url)
    # "/" is in every address.
    return len(path) > 1 and re.search(rf"(?<![\w/-]){re.escape(path)}(?![\w/-])", text) is not None


def _named(text: str, at: datetime, requests: tuple[Request, ...]) -> int | None:
    """The request with its path in the text that is closest in time."""
    found = [(abs(at - request.at), place) for place, request in enumerate(requests) if _names(text, request)]
    return min(found)[1] if found else None


def _distance(at: datetime, request: Request) -> timedelta:
    """How far a moment is from a request. Negative before it, and zero while it was open."""
    end = request.at + timedelta(milliseconds=request.duration_ms)
    return at - request.at if at < request.at else at - end if at > end else timedelta()


def _moved(lines: list[Line], requests: tuple[Request, ...]) -> list[Line]:
    """The lines by the clock of the browser. How far off the log is shows in the lines that name a request."""
    away = []
    for line in lines:
        if line.at is None:
            continue
        near = [_distance(line.at, request) for request in requests if _names(line.text, request)]
        near = [distance for distance in near if abs(distance) <= SKEW_MAX]
        if near:
            away.append(min(near, key=abs))
    shift = median(away) if away else timedelta()
    if abs(shift) <= timedelta(milliseconds=50):
        return lines
    return [Line(line.text, line.at - shift if line.at else None, line.is_naive, line.is_error) for line in lines]


def _log_pieces(lines: list[Line], material: Material, path: str | None, seq: int | None) -> list[Piece]:
    """The lines that say something about the failure: errors, and what belongs to a failed request."""
    pieces = []
    for line in _moved(lines, material.requests):
        link, linked_by = _request_of(line, material.requests)
        if not line.is_error and linked_by != "path":
            continue
        name = f"{path}: " if path else "server log: "
        piece = Piece(
            "log", name + first_line(headline(line.text)), line.at, seq, line.text, link=link, linked_by=linked_by
        )
        piece.failure = _during(material, line.at) if line.at else None
        pieces.append(piece)
    return pieces


def _request_of(line: Line, requests: tuple[Request, ...]) -> tuple[int | None, LinkedBy | None]:
    if line.at is None:
        return None, None
    named = _named(line.text, line.at, requests)
    if named is not None:
        return named, "path"
    open_then = [place for place, request in enumerate(requests) if abs(_distance(line.at, request)) <= AROUND]
    # With two that fit equally well, nobody can tell.
    return (open_then[0], "time") if len(open_then) == 1 else (None, None)


def _others(material: Material) -> list[Piece]:
    pieces = []
    if material.problem:
        detail = f"{material.problem}\n{material.output[-DETAIL_MAX:]}"
        pieces.append(
            Piece("command", clean(material.problem, TEXT_MAX), material.finished_at, material.output_seq, detail)
        )
    elif material.output and not any(failure.error for failure in material.failures):
        text = f"The test command ended with exit code {material.exit_code}"
        detail = material.output[-DETAIL_MAX:]
        pieces.append(Piece("command", text, material.finished_at, material.output_seq, detail))
    if material.healthy is not None:
        says = "answered" if material.healthy else "did not answer"
        text = f"The health address of the project {says} after the tests"
        pieces.append(Piece("health", text, material.finished_at, None, text))
    if material.environment:
        note = material.environment
        text = f"{ENVIRONMENT}: {note.text}"
        pieces.append(Piece("health", text, note.at, note.seq, text))
    for path, seq in material.changes:
        pieces.append(Piece("change", f"The run changed {path}", None, seq, path))
    return pieces


def _in_order(pieces: list[Piece], material: Material) -> list[Piece]:
    """In the order of time, without repeating itself, and not longer than a person reads."""
    seen: set[tuple[str, str]] = set()
    kept = []
    for piece in pieces:
        piece.text = clean(" ".join(piece.text.split()), TEXT_MAX)
        # The same line again and again says nothing new.
        key = (piece.source, re.sub(r"\d+", "0", piece.text)) if piece.source in ("log", "console") else None
        if key is None or key not in seen:
            kept.append(piece)
        if key:
            seen.add(key)
    if len(kept) > PIECES_MAX:
        kept = sorted(kept, key=lambda piece: _weight(piece, material))[:PIECES_MAX]
    # A test fails after what made it fail, when both are at the same moment.
    rank = {"request": 0, "log": 1, "console": 2, "test": 3, "command": 4, "health": 5, "change": 6}
    timed = sorted(
        (piece for piece in kept if piece.at), key=lambda piece: (piece.at or material.finished_at, rank[piece.source])
    )
    timeless = sorted((piece for piece in kept if piece.at is None), key=lambda piece: rank[piece.source])
    ordered = [*timed, *timeless]
    for number, piece in enumerate(ordered, 1):
        piece.number = number
    return ordered


def _weight(piece: Piece, material: Material) -> tuple[int, float]:
    """What goes first when there is too much: the failures, then what is connected, then what is close in time."""
    if piece.source in ("test", "command", "health"):
        return 0, 0
    if piece.source == "change":
        named = any(
            same_file(frame.path, piece.detail)
            for failure in material.failures
            for frame in frames_of(failure.stack or failure.error)
        )
        return (1 if named else 4), 0
    ends = [failure.ended_at for failure in material.failures if failure.ended_at]
    away = min((abs((piece.at - end).total_seconds()) for end in ends), default=0) if piece.at else 1e9
    return (2 if piece.link is not None or piece.failure is not None else 3), away
