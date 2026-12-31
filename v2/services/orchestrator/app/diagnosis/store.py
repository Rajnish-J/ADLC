"""The tables of a diagnosis: reads what is known about a failure, and writes what was found out.

Every change locks the row of the run first, as app/runs does. The errors, commands and quotes in these tables are
evidence (ADR 0011): they are deleted at their end date, and when somebody deletes the evidence of the run.
"""

from collections.abc import Collection, Iterable
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from sqlalchemy import RowMapping, delete, func, insert, or_, select, text, true, update
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.tables import (
    debug_sessions,
    diagnoses,
    projects,
    run_artifacts,
    run_events,
    run_steps,
    runs,
    test_results,
    test_runs,
)
from app.diagnosis.model import Failure, Log, Material, Note, Piece, Report, Request
from app.diagnosis.reading import first_line
from app.errors import conflict
from app.gates.tests_check import all_passed

OPEN: tuple[str, ...] = ("collecting", "diagnosing")
"""A session that still waits for its diagnosis."""
Trigger = Literal["tests_failed", "person", "agent"]

FAILURES_MAX = 200
BROWSER_MAX = 300
LOGS_MAX = 12
CONSOLE_CHARS = 4_000
AROUND = timedelta(seconds=2)
"""How far before and after the tests something still counts."""
EXPIRED_AT_ONCE = 200


@dataclass(frozen=True)
class NewSession:
    run_id: str
    trigger: Trigger
    step_id: str | None = None
    test_run_id: str | None = None
    user_id: str | None = None


async def add_session(connection: AsyncConnection, session: NewSession) -> str:
    values = {
        "run_id": session.run_id,
        "step_id": session.step_id,
        "test_run_id": session.test_run_id,
        "trigger": session.trigger,
        "started_by": session.user_id,
    }
    query = insert(debug_sessions).values(values).returning(debug_sessions.c.id)
    session_id: str = (await connection.execute(query)).scalar_one()
    return session_id


async def find_session(connection: AsyncConnection, session_id: str, *, lock: bool = False) -> RowMapping | None:
    """Locked, with its run first: whoever changes a session or deletes evidence takes the two in this order."""
    if lock:
        run = select(debug_sessions.c.run_id).where(debug_sessions.c.id == session_id).scalar_subquery()
        await connection.execute(select(runs.c.id).where(runs.c.id == run).with_for_update())
    query = select(debug_sessions).where(debug_sessions.c.id == session_id)
    return (await connection.execute(query.with_for_update() if lock else query)).mappings().one_or_none()


async def open_sessions(connection: AsyncConnection) -> list[str]:
    query = select(debug_sessions.c.id).where(debug_sessions.c.status.in_(OPEN)).order_by(debug_sessions.c.updated_at)
    return list((await connection.execute(query)).scalars())


async def set_status(
    connection: AsyncConnection, session_id: str, status: str, *, only_from: Collection[str] = OPEN
) -> bool:
    """Gives False, and changes nothing, when the session has another status than one of `only_from`."""
    statement = (
        update(debug_sessions)
        .where(debug_sessions.c.id == session_id, debug_sessions.c.status.in_(only_from))
        .values(status=status, updated_at=func.now())
    )
    return (await connection.execute(statement)).rowcount > 0


async def save_report(connection: AsyncConnection, session_id: str, report: Report) -> bool:
    """Adds the diagnosis to its session. Gives False when nobody waits for it any more."""
    session = await find_session(connection, session_id, lock=True)
    if session is None or session["status"] not in OPEN:
        return False
    last = select(func.coalesce(func.max(diagnoses.c.version), 0)).where(diagnoses.c.session_id == session_id)
    values = {
        "session_id": session_id,
        "version": (await connection.execute(last)).scalar_one() + 1,
        "timeline": [_piece_json(piece) for piece in report.timeline],
        "causes": [cause.as_json() for cause in report.causes],
        "model": report.model,
        "no_ai_reason": report.no_ai_reason,
        "tokens_in": report.tokens_in or None,
        "tokens_out": report.tokens_out or None,
        "expires_at": report.expires_at,
    }
    await connection.execute(insert(diagnoses).values(values))
    return await set_status(connection, session_id, "diagnosed")


def _piece_json(piece: Piece) -> dict[str, Any]:
    """As EvidenceRefSchema in packages/contracts/src/debug.ts has it."""
    at = piece.at.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z") if piece.at else None
    return {"number": piece.number, "source": piece.source, "at": at, "text": piece.text, "seq": piece.seq}


async def close_session(
    connection: AsyncConnection, session_id: str, user_id: str, status: str, resolution: str | None
) -> bool:
    """Gives False when it is closed already."""
    statement = (
        update(debug_sessions)
        .where(debug_sessions.c.id == session_id, debug_sessions.c.status.in_((*OPEN, "diagnosed")))
        .values(status=status, resolution=resolution, closed_by=user_id, closed_at=func.now(), updated_at=func.now())
    )
    return (await connection.execute(statement)).rowcount > 0


async def rate_diagnosis(
    connection: AsyncConnection,
    session_id: str,
    diagnosis_id: str,
    user_id: str,
    verdict: str | None,
    right_cause: int | None,
) -> Literal["rated", "no_diagnosis", "no_cause"]:
    query = select(diagnoses.c.causes).where(diagnoses.c.id == diagnosis_id, diagnoses.c.session_id == session_id)
    row = (await connection.execute(query.with_for_update())).one_or_none()
    if row is None:
        return "no_diagnosis"
    if right_cause is not None and right_cause >= len(row.causes):
        return "no_cause"
    rated = {"rated_by": user_id, "rated_at": func.now()} if verdict else {"rated_by": None, "rated_at": None}
    await connection.execute(
        update(diagnoses)
        .where(diagnoses.c.id == diagnosis_id)
        .values(verdict=verdict, right_cause=right_cause, **rated)
    )
    return "rated"


# Test runs


@dataclass(frozen=True)
class TestReport:
    """A test run as the gateway sends it. Without `command`, `error` and `stack` when the project records no output."""

    __test__ = False  # Not a test, whatever pytest thinks.

    id: str
    run_id: str
    values: dict[str, Any]
    results: list[dict[str, Any]]

    @property
    def passed(self) -> bool:
        run = self.values
        return all_passed(run["passed"], run["failed"], run["broken"], run["exit_code"], run["problem"])

    @property
    def has_text(self) -> bool:
        return bool(self.values.get("command")) or any(row.get("error") or row.get("stack") for row in self.results)


async def add_test_run(connection: AsyncConnection, report: TestReport, expires_at: datetime) -> bool:
    """Gives False when it is there already. The run must be locked."""
    known = select(test_runs.c.run_id).where(test_runs.c.id == report.id)
    run_id = (await connection.execute(known)).scalar_one_or_none()
    if run_id is not None:
        if run_id != report.run_id:
            raise conflict("other_run", "This test run belongs to another run.")
        return False
    values = {"id": report.id, "run_id": report.run_id, "expires_at": expires_at if report.has_text else None}
    await connection.execute(insert(test_runs).values({**report.values, **values}))
    if report.results:
        rows = [{**row, "test_run_id": report.id, "seq": seq} for seq, row in enumerate(report.results)]
        await connection.execute(insert(test_results), rows)
    return True


async def has_test_run(connection: AsyncConnection, run_id: str, test_run_id: str) -> bool:
    query = select(test_runs.c.id).where(test_runs.c.id == test_run_id, test_runs.c.run_id == run_id)
    return (await connection.execute(query)).scalar_one_or_none() is not None


async def session_of_test_run(connection: AsyncConnection, test_run_id: str) -> str | None:
    """The session that was opened when the tests failed."""
    query = select(debug_sessions.c.id).where(
        debug_sessions.c.test_run_id == test_run_id, debug_sessions.c.trigger == "tests_failed"
    )
    return (await connection.execute(query)).scalars().first()


# Deleting


async def delete_debug_content(connection: AsyncConnection, run_id: str) -> None:
    """What a person deletes with the evidence of a run. The numbers of its test runs stay, and so do its sessions."""
    of_run = select(debug_sessions.c.id).where(debug_sessions.c.run_id == run_id)
    await connection.execute(delete(diagnoses).where(diagnoses.c.session_id.in_(of_run)))
    # A diagnosis that is being made now must not bring anything back.
    await connection.execute(
        update(debug_sessions)
        .where(debug_sessions.c.run_id == run_id, debug_sessions.c.status.in_(OPEN))
        .values(status="dismissed", closed_at=func.now(), updated_at=func.now())
    )
    ids = (
        await connection.execute(select(test_runs.c.id).where(test_runs.c.run_id == run_id).with_for_update())
    ).scalars()
    await _forget_text(connection, list(ids))


async def expire_debug_content(connection: AsyncConnection) -> int:
    """Deletes what is past its end date, some at a time."""
    old = (
        select(diagnoses.c.id)
        .where(diagnoses.c.expires_at < func.now())
        .order_by(diagnoses.c.expires_at)
        .limit(EXPIRED_AT_ONCE)
        .with_for_update(skip_locked=True)
    )
    gone = (await connection.execute(delete(diagnoses).where(diagnoses.c.id.in_(old)))).rowcount
    query = (
        select(test_runs.c.id)
        .where(test_runs.c.expires_at < func.now())
        .order_by(test_runs.c.expires_at)
        .limit(EXPIRED_AT_ONCE)
        .with_for_update(skip_locked=True)
    )
    ids = list((await connection.execute(query)).scalars())
    await _forget_text(connection, ids)
    return gone + len(ids)


async def _forget_text(connection: AsyncConnection, test_run_ids: list[str]) -> None:
    if not test_run_ids:
        return
    await connection.execute(
        update(test_results)
        .where(
            test_results.c.test_run_id.in_(test_run_ids),
            or_(test_results.c.error.is_not(None), test_results.c.stack.is_not(None)),
        )
        .values(error=None, stack=None)
    )
    await connection.execute(
        update(test_runs).where(test_runs.c.id.in_(test_run_ids)).values(command=None, expires_at=None)
    )


# Collecting


async def load_material(connection: AsyncConnection, session: RowMapping) -> Material:
    """Everything the platform knows about the failure of a session."""
    run_id = session["run_id"]
    test_run = None
    if session["test_run_id"]:
        query = select(test_runs).where(test_runs.c.id == session["test_run_id"])
        test_run = (await connection.execute(query)).mappings().one_or_none()
    started_at, finished_at = await _window(connection, session, test_run)
    events = await _events(connection, run_id, started_at, finished_at, of_tests=test_run is not None)
    commands = [event for event in events if event["type"] == "command.finished" and event["data"].get("exitCode") != 0]
    failed = [event for event in events if event["type"] == "test.finished"]
    command = commands[-1] if commands else None
    failures = await _failures(connection, test_run, failed)
    console = [event for event in events if event["type"] == "browser.console"]
    logs = [event for event in events if event["type"] == "log.captured"]
    dates = [event["expires_at"] for event in events if event["expires_at"]]
    if test_run is not None and test_run["expires_at"]:
        dates.append(test_run["expires_at"])
    return Material(
        started_at=started_at,
        finished_at=finished_at,
        failures=tuple(failures),
        exit_code=test_run["exit_code"]
        if test_run is not None
        else (command["data"].get("exitCode") if command else None),
        problem=test_run["problem"] if test_run is not None else None,
        output=(command["content"] or "") if command else "",
        output_seq=command["seq"] if command else None,
        requests=tuple(request for event in events if (request := _request(event))),
        console=tuple(Note(event["at"], event["content"], event["seq"]) for event in console if event["content"]),
        logs=tuple(Log(event["content"], event["path"], event["seq"]) for event in logs if event["content"]),
        changes=tuple(await _changes(connection, run_id, finished_at)),
        environment=await _environment(connection, run_id, finished_at),
        healthy=test_run["is_healthy"] if test_run is not None else None,
        expires_at=min(dates, default=None),
        may_use_ai=await _may_use_ai(connection, run_id),
    )


async def _window(
    connection: AsyncConnection, session: RowMapping, test_run: RowMapping | None
) -> tuple[datetime, datetime]:
    """From when until when something can belong to the failure: the tests, else the step, else the run."""
    if test_run is not None:
        return test_run["started_at"], test_run["finished_at"]
    table = run_steps if session["step_id"] else runs
    query = select(table.c.started_at, table.c.finished_at)
    if session["step_id"]:
        query = query.where(run_steps.c.run_id == session["run_id"], run_steps.c.step_id == session["step_id"])
    else:
        query = query.where(runs.c.id == session["run_id"])
    row = (await connection.execute(query)).one_or_none()
    asked: datetime = session["created_at"]
    started_at = row.started_at if row and row.started_at else asked - timedelta(hours=1)
    finished_at = min(row.finished_at, asked) if row and row.finished_at else asked
    return started_at, max(started_at, finished_at)


async def _events(
    connection: AsyncConnection, run_id: str, started_at: datetime, finished_at: datetime, *, of_tests: bool
) -> list[RowMapping]:
    """What was seen in that time, with its content. The latest, when there is more than anyone can read.

    For tests, a command that the coding agent ran itself is left out: a search that found nothing also fails, and says
    nothing about them.
    """
    in_time = (
        run_events.c.run_id == run_id,
        run_events.c.at >= started_at - AROUND,
        run_events.c.at <= finished_at + AROUND,
    )
    artifact = (run_artifacts.c.run_id == run_events.c.run_id) & (run_artifacts.c.seq == run_events.c.seq)
    found: list[RowMapping] = []
    for types, limit, chars, more in (
        (("test.finished",), FAILURES_MAX, CONSOLE_CHARS, run_events.c.data["result"].astext == "failed"),
        (("browser.console", "browser.request"), BROWSER_MAX, CONSOLE_CHARS, true()),
        (("log.captured", "command.finished"), LOGS_MAX, 100_100, run_events.c.tool.is_(None) if of_tests else true()),
    ):
        query = (
            select(
                run_events.c.seq,
                run_events.c.at,
                run_events.c.type,
                run_events.c.path,
                run_events.c.summary,
                run_events.c.data,
                func.left(run_artifacts.c.content, chars).label("content"),
                run_artifacts.c.expires_at,
            )
            .select_from(run_events.outerjoin(run_artifacts, artifact))
            .where(*in_time, run_events.c.type.in_(types), more)
            .order_by(run_events.c.seq.desc())
            .limit(limit)
        )
        found += (await connection.execute(query)).mappings()
    return sorted(found, key=lambda event: event["seq"])


async def _failures(
    connection: AsyncConnection, test_run: RowMapping | None, events: list[RowMapping]
) -> list[Failure]:
    seqs = {(event["summary"], event["path"]): event for event in events}
    single: list[tuple[str, Failure]] = []
    if test_run is not None:
        query = (
            select(test_results)
            .where(test_results.c.test_run_id == test_run["id"], test_results.c.status == "failed")
            .order_by(test_results.c.seq)
            .limit(FAILURES_MAX)
        )
        for row in (await connection.execute(query)).mappings():
            event = seqs.get((row["name"], row["file"]))
            failure = Failure(
                row["name"],
                row["file"],
                row["error"] or "",
                row["stack"] or "",
                event["at"] if event else None,
                row["duration_ms"],
                seq=event["seq"] if event else None,
            )
            single.append((row["signature"] or f"{row['file']} {first_line(failure.error)}", failure))
    else:
        for event in events:
            failure = Failure(
                event["summary"],
                event["path"],
                event["content"] or "",
                ended_at=event["at"],
                duration_ms=event["data"].get("durationMs"),
                seq=event["seq"],
            )
            single.append((first_line(failure.error) or str(event["seq"]), failure))
    return grouped(single)


def grouped(failures: Iterable[tuple[str, Failure]]) -> list[Failure]:
    """One for each way to fail, the one that came first."""
    groups: dict[str, Failure] = {}
    for key, failure in failures:
        first = groups.get(key)
        groups[key] = replace(first, count=first.count + 1) if first else failure
    return list(groups.values())


def _request(event: RowMapping) -> Request | None:
    if event["type"] != "browser.request" or not event["summary"]:
        return None
    method, _, url = event["summary"].partition(" ")
    data = event["data"]
    return Request(event["at"], method, url, data.get("status"), data.get("durationMs") or 0, event["seq"])


async def _changes(connection: AsyncConnection, run_id: str, until: datetime) -> list[tuple[str, int | None]]:
    """The files that the run changed before the failure."""
    query = (
        select(run_events.c.path, func.max(run_events.c.seq))
        .where(
            run_events.c.run_id == run_id,
            run_events.c.type == "file.changed",
            run_events.c.path.is_not(None),
            run_events.c.at <= until,
        )
        .group_by(run_events.c.path)
    )
    changes: dict[str, int | None] = {row[0]: row[1] for row in await connection.execute(query)}
    steps = select(run_steps.c.changed_files).where(run_steps.c.run_id == run_id, run_steps.c.started_at <= until)
    for files in (await connection.execute(steps)).scalars():
        for path in files:
            changes.setdefault(path, None)
    return sorted(changes.items())


async def _environment(connection: AsyncConnection, run_id: str, until: datetime) -> Note | None:
    query = (
        select(run_events.c.at, run_events.c.summary, run_events.c.data, run_events.c.seq)
        .where(run_events.c.run_id == run_id, run_events.c.type == "environment.checked", run_events.c.at <= until)
        .order_by(run_events.c.seq.desc())
        .limit(1)
    )
    event = (await connection.execute(query)).mappings().one_or_none()
    if event is None or event["data"].get("passed") is not False:
        return None
    return Note(event["at"], event["summary"], event["seq"])


async def _may_use_ai(connection: AsyncConnection, run_id: str) -> bool:
    """Off, unless the owner of the project switched it on. Anything else than a plain yes is a no."""
    query = select(projects.c.settings).select_from(runs.join(projects)).where(runs.c.id == run_id)
    settings = (await connection.execute(query)).scalar_one_or_none()
    return isinstance(settings, dict) and settings.get("evidenceToAi") is True


async def database_time(connection: AsyncConnection) -> datetime:
    now: datetime = (await connection.execute(text("SELECT now()"))).scalar_one()
    return now
