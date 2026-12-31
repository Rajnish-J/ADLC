"""Diagnoses in a real Postgres: what is collected, how a session goes on after a restart, and how its texts go."""

import asyncio
import json
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest
from fake_provider import Provider, fake_provider
from live_runs import WINDOW, Project, Reports, process, project_in
from sqlalchemy import insert, select
from test_evidence_db import SPEC, contents, refusal, send
from test_gate_evaluator import reply

from app.ai.client import AiClient, create_ai_client
from app.config import AiSettings
from app.db.tables import debug_sessions, diagnoses, test_results, test_runs
from app.diagnosis.graph import diagnose
from app.diagnosis.model import Material
from app.diagnosis.service import Diagnoser
from app.diagnosis.store import (
    NewSession,
    TestReport,
    database_time,
    find_session,
    load_material,
    save_report,
    set_status,
)
from app.runs.evidence import Content, Evidence, delete_evidence
from app.runs.runner import Runner
from app.runs.sweeper import sweep

POOL = "Error: timeout exceeded when trying to connect"


@pytest.fixture
def provider() -> Iterator[Provider]:
    said = {"title": "The pool is empty", "explanation": "Why.", "confidence": "high", "evidence": [1]}
    with fake_provider(lambda: reply(json.dumps({"causes": [said]}))) as found:
        yield found


def client(provider: Provider) -> AiClient | None:
    return create_ai_client(AiSettings(provider.url, "key", "judge-1", None, 128_000))


@asynccontextmanager
async def diagnosing(
    runner: Runner, ai: AiClient | None = None, reports: Reports | None = None
) -> AsyncIterator[Diagnoser]:
    found = Diagnoser(runner.engine, runner.locks, ai, reports)
    try:
        yield found
    finally:
        await found.close()


async def rows(project: Project, table: Any) -> list[dict[str, Any]]:
    async with project.engine.connect() as connection:
        return [dict(row) for row in (await connection.execute(select(table))).mappings()]


async def failed_tests(project: Project, run_id: str, keep_days: int = 30) -> str:
    """A run of the tests with one failure, a failed request and a log, as the extension sends them."""
    async with project.engine.connect() as connection:
        now: datetime = await database_time(connection)

    def seen(seconds: float, type: str, text: str | None = None, kind: str = "output", **values: Any) -> Evidence:
        content = Content(kind, text, truncated=False) if text else None
        return Evidence(str(uuid4()), now - timedelta(seconds=seconds), type, content=content, **values)

    stamp = f"{now - timedelta(seconds=10):%Y-%m-%dT%H:%M:%S.%f}Z"
    answer = {"status": 500, "durationMs": 2_000}
    await send(
        project,
        run_id,
        seen(90, "command.finished", "from before", data={"exitCode": 1}),
        seen(50, "file.changed", path="src/pay.ts"),
        seen(12, "browser.request", summary="POST http://localhost:3000/api/pay", data=answer),
        seen(9, "test.finished", path="pay.test.ts", summary="is fine", data={"result": "passed"}),
        seen(8, "test.finished", path="pay.test.ts", summary="pays", data={"result": "failed", "durationMs": 5_000}),
        seen(5, "log.captured", f"{stamp} {POOL}", "log"),
        seen(5, "command.finished", "1 failed", data={"exitCode": 1}),
        # What the coding agent ran itself is not the command of the tests.
        seen(4, "command.finished", "no matches", data={"exitCode": 1}, tool="Bash"),
        keep_days=keep_days,
    )
    test_run_id = str(uuid4())
    async with project.engine.begin() as connection:
        await connection.execute(
            insert(test_runs).values(
                id=test_run_id,
                run_id=run_id,
                runner="vitest",
                name="Unit tests",
                command="npm test",
                passed=1,
                failed=1,
                exit_code=1,
                is_healthy=True,
                started_at=now - timedelta(seconds=20),
                finished_at=now - timedelta(seconds=5),
                expires_at=now + timedelta(days=keep_days),
            )
        )
        failure = {"error": "expected 500 to be 200", "stack": "    at pay (src/pay.ts:4:2)", "signature": "abc"}
        about = {"test_run_id": test_run_id, "file": "pay.test.ts"}
        await connection.execute(insert(test_results).values(**about, seq=0, name="is fine", status="passed"))
        await connection.execute(
            insert(test_results).values(**about, **failure, seq=1, name="pays", status="failed", duration_ms=5_000)
        )
    return test_run_id


async def collected(project: Project, session_id: str) -> Material:
    async with project.engine.connect() as connection:
        session = await find_session(connection, session_id)
        assert session is not None
        return await load_material(connection, session)


def test_a_failed_test_run_is_collected_and_diagnosed(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner, diagnosing(runner) as diagnoser:
            run_id = await project.start(runner, SPEC)
            test_run_id = await failed_tests(project, run_id)
            asked = NewSession(run_id, "tests_failed", "work-1", test_run_id, project.user_id)
            session_id = await diagnoser.request(asked)
            await diagnoser.idle()

            material = await collected(project, session_id)
            [failure] = material.failures
            assert (failure.name, failure.error, failure.duration_ms) == ("pays", "expected 500 to be 200", 5_000)
            assert failure.ended_at is not None and failure.seq is not None
            [request] = material.requests
            assert (request.method, request.url) == ("POST", "http://localhost:3000/api/pay")
            assert (request.status, request.duration_ms) == (500, 2_000)
            assert [log.text.split("Z ")[1] for log in material.logs] == [POOL]
            assert [path for path, _ in material.changes] == ["src/pay.ts"]
            assert (material.output, material.healthy, material.may_use_ai) == ("1 failed", True, False)

            [session] = await rows(project, debug_sessions)
            assert (session["status"], session["started_by"]) == ("diagnosed", project.user_id)
            [diagnosis] = await rows(project, diagnoses)
            assert (diagnosis["version"], diagnosis["model"], diagnosis["no_ai_reason"]) == (1, None, "not_configured")
            assert diagnosis["causes"][0]["title"] == "The database has no free connection"
            numbers = {piece["number"] for piece in diagnosis["timeline"]}
            assert all(set(cause["evidence"]) <= numbers for cause in diagnosis["causes"])
            assert diagnosis["expires_at"] == material.expires_at
            # No longer than the first of what it quotes.
            dates = [row["expires_at"] for row in [*await contents(project), *await rows(project, test_runs)]]
            assert material.expires_at == min(dates)

    asyncio.run(scenario())


def test_a_session_without_a_test_run_uses_what_the_step_left(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner, diagnosing(runner) as diagnoser:
            run_id = await project.start(runner, SPEC)
            await project.execute("UPDATE run_steps SET started_at = now() - interval '1 minute'")
            await project.execute("UPDATE runs SET started_at = now() - interval '1 minute'")
            await failed_tests(project, run_id)
            for step_id in ("work-1", None):
                session_id = await diagnoser.request(NewSession(run_id, "person", step_id))
                await diagnoser.idle()
                material = await collected(project, session_id)
                assert [failure.name for failure in material.failures] == ["pays"]
                assert (material.output, material.exit_code) == ("no matches", 1)

    asyncio.run(scenario())


def test_evidence_goes_to_the_model_only_when_the_owner_allows_it(database: str, provider: Provider) -> None:
    async def scenario() -> None:
        async with (
            project_in(database) as project,
            process(database) as runner,
            diagnosing(runner, client(provider)) as diagnoser,
        ):
            run_id = await project.start(runner, SPEC)
            test_run_id = await failed_tests(project, run_id)
            session_id = await diagnoser.request(NewSession(run_id, "tests_failed", test_run_id=test_run_id))
            await diagnoser.idle()
            # A setting that is not a plain yes is a no.
            await project.execute("""UPDATE projects SET settings = '{"evidenceToAi": "true"}'""")
            await diagnoser.again(session_id)
            await diagnoser.idle()
            assert provider.requests == []

            await project.execute("""UPDATE projects SET settings = '{"evidenceToAi": true}'""")
            await diagnoser.again(session_id)
            await diagnoser.idle()
            assert len(provider.requests) == 1
            found = sorted(await rows(project, diagnoses), key=lambda row: row["version"])
            assert [(row["version"], row["model"], row["no_ai_reason"]) for row in found] == [
                (1, None, "not_allowed"),
                (2, None, "not_allowed"),
                (3, "judge-1", None),
            ]
            assert (found[2]["tokens_in"], found[2]["tokens_out"]) == (10, 2)
            # The budget of the run is not touched.
            assert (await project.run(run_id))["tokens_in"] == 0

    asyncio.run(scenario())


def test_a_diagnosis_that_was_cut_off_starts_again(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner, diagnosing(runner) as diagnoser:
            run_id = await project.start(runner, SPEC)
            test_run_id = await failed_tests(project, run_id)
            for status in ("collecting", "diagnosing"):
                await project.execute(
                    "INSERT INTO debug_sessions (run_id, test_run_id, trigger, status) "
                    f"VALUES (:run, :tests, 'agent', '{status}')",
                    run=run_id,
                    tests=test_run_id,
                )
            await sweep(runner, diagnoser)
            await diagnoser.idle()
            assert [row["status"] for row in await rows(project, debug_sessions)] == ["diagnosed"] * 2
            assert all(row["causes"] for row in await rows(project, diagnoses))

    asyncio.run(scenario())


def test_a_diagnosis_that_never_works_is_given_up(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner, diagnosing(runner) as diagnoser:
            run_id = await project.start(runner, SPEC)
            await project.execute(
                "INSERT INTO debug_sessions (run_id, trigger, status, updated_at) "
                "VALUES (:run, 'agent', 'diagnosing', now() - interval '16 minutes')",
                run=run_id,
            )
            await sweep(runner, diagnoser)
            await diagnoser.idle()
            [session] = await rows(project, debug_sessions)
            [diagnosis] = await rows(project, diagnoses)
            assert (session["status"], diagnosis["causes"], diagnosis["no_ai_reason"]) == ("diagnosed", [], "failed")

    asyncio.run(scenario())


def test_two_processes_make_one_diagnosis(database: str) -> None:
    async def scenario() -> None:
        async with (
            project_in(database) as project,
            process(database) as one,
            process(database) as two,
            diagnosing(one) as first,
            diagnosing(two) as second,
        ):
            run_id = await project.start(one, SPEC)
            test_run_id = await failed_tests(project, run_id)
            session_id = await first.request(NewSession(run_id, "tests_failed", test_run_id=test_run_id))
            second.start(session_id)
            await asyncio.gather(first.idle(), second.idle())
            assert len(await rows(project, diagnoses)) == 1

    asyncio.run(scenario())


def test_only_a_diagnosed_session_is_asked_again(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner, diagnosing(runner) as diagnoser:
            run_id = await project.start(runner, SPEC)
            session_id = await diagnoser.request(NewSession(run_id, "person"))
            await diagnoser.idle()
            await project.execute("UPDATE debug_sessions SET status = 'collecting'")
            assert await refusal(diagnoser.again(session_id)) == (409, "already_running")
            await project.execute("UPDATE debug_sessions SET status = 'resolved'")
            assert await refusal(diagnoser.again(session_id)) == (409, "session_closed")
            assert await refusal(diagnoser.again(str(uuid4()))) == (404, "not_found")

    asyncio.run(scenario())


def test_deleting_the_evidence_deletes_the_diagnoses_and_errors(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner, diagnosing(runner) as diagnoser:
            run_id, other = await project.start(runner, SPEC), await project.start(runner, SPEC)
            for id in (run_id, other):
                await diagnoser.request(NewSession(id, "tests_failed", test_run_id=await failed_tests(project, id)))
                await diagnoser.idle()
            await diagnoser.again((await rows(project, debug_sessions))[0]["id"])
            await diagnoser.idle()

            # One that is being made right now must not bring anything back.
            waiting = await diagnoser_session(project, run_id)
            material = await collected(project, waiting)

            async def collect() -> Material:
                return material

            report = await diagnose(collect, None)
            assert await delete_evidence(project.engine, run_id) is True
            async with project.engine.begin() as connection:
                assert await save_report(connection, waiting, report) is False

            sessions = {row["id"]: row for row in await rows(project, debug_sessions)}
            assert sessions[waiting]["status"] == "dismissed"
            assert {sessions[row["session_id"]]["run_id"] for row in await rows(project, diagnoses)} == {other}
            kept = {row["run_id"]: row for row in await rows(project, test_runs)}
            assert (kept[run_id]["command"], kept[run_id]["expires_at"], kept[run_id]["failed"]) == (None, None, 1)
            assert kept[other]["command"] == "npm test"
            errors = {(row["test_run_id"], row["error"], row["stack"]) for row in await rows(project, test_results)}
            assert {entry[1:] for entry in errors if entry[0] == kept[run_id]["id"]} == {(None, None)}
            assert len([entry for entry in errors if entry[1]]) == 1

    asyncio.run(scenario())


async def diagnoser_session(project: Project, run_id: str) -> str:
    async with project.engine.begin() as connection:
        values = {"run_id": run_id, "trigger": "agent", "status": "diagnosing"}
        statement = insert(debug_sessions).values(values).returning(debug_sessions.c.id)
        session_id: str = (await connection.execute(statement)).scalar_one()
    return session_id


def test_texts_past_their_end_date_are_deleted(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner, diagnosing(runner) as diagnoser:
            run_id = await project.start(runner, SPEC)
            test_run_id = await failed_tests(project, run_id)
            await diagnoser.request(NewSession(run_id, "tests_failed", test_run_id=test_run_id))
            await diagnoser.idle()
            await sweep(runner)
            assert len(await rows(project, diagnoses)) == 1

            await project.execute("UPDATE diagnoses SET expires_at = now() - interval '1 second'")
            await project.execute("UPDATE test_runs SET expires_at = now() - interval '1 second'")
            await sweep(runner)
            assert await rows(project, diagnoses) == []
            [test_run] = await rows(project, test_runs)
            assert (test_run["command"], test_run["expires_at"], test_run["failed"]) == (None, None, 1)
            results = await rows(project, test_results)
            assert [(row["error"], row["stack"]) for row in results] == [(None, None)] * 2
            assert "abc" in {row["signature"] for row in results}

    asyncio.run(scenario())


def test_a_session_changes_only_from_the_status_that_is_expected(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:
            run_id = await project.start(runner, SPEC)
            session_id = await diagnoser_session(project, run_id)
            async with project.engine.begin() as connection:
                assert await set_status(connection, session_id, "resolved", only_from=("diagnosed",)) is False
                assert await set_status(connection, session_id, "diagnosed") is True

    asyncio.run(scenario())


def report_of(run_id: str, time: datetime, **values: Any) -> TestReport:
    about = {
        "step_id": "work-1",
        "runner": "vitest",
        "name": "Unit tests",
        "command": "npm test",
        "commit_sha": None,
        "tree_hash": "a" * 40,
        "passed": 1,
        "failed": 1,
        "skipped": 0,
        "broken": 0,
        "exit_code": 1,
        "problem": None,
        "is_healthy": None,
        "is_partial": False,
        "started_at": time,
        "finished_at": time,
    }
    result = {"name": "pays", "file": "a.test.ts", "line": 3, "status": "failed", "duration_ms": 5, "retries": 0}
    texts = {"error": f"{POOL}", "stack": None, "signature": "0123456789abcdef"}
    passed = {**result, "name": "fine", "status": "passed", "error": None, "stack": None, "signature": None}
    return TestReport(str(uuid4()), run_id, {**about, **values}, [passed, {**result, **texts}])


def test_a_failed_test_run_opens_one_session_however_often_it_is_sent(database: str) -> None:
    async def scenario() -> None:
        reports = Reports()
        async with (
            project_in(database) as project,
            process(database) as runner,
            diagnosing(runner, reports=reports) as diagnoser,
        ):
            run_id = await project.start(runner, SPEC)
            async with project.engine.connect() as connection:
                now = await database_time(connection)
            report = report_of(run_id, now)
            session_id = await diagnoser.report(project.user_id, WINDOW, 30, report)
            await diagnoser.idle()
            assert session_id is not None
            assert await diagnoser.report(project.user_id, WINDOW, 30, report) == session_id

            [test_run] = await rows(project, test_runs)
            assert (test_run["command"], test_run["failed"]) == ("npm test", 1)
            assert 29 < (test_run["expires_at"] - now).total_seconds() / 86_400 < 31
            assert [row["seq"] for row in await rows(project, test_results)] == [0, 1]
            [session] = await rows(project, debug_sessions)
            assert (session["trigger"], session["step_id"]) == ("tests_failed", "work-1")
            assert session["status"] == "diagnosed"
            assert [(change.action, change.debug_session_id) for change in reports.sent if change.debug_session_id] == [
                ("opened", session_id),
                ("diagnosed", session_id),
            ]
            assert (await rows(project, diagnoses))[0]["causes"][0]["title"] == "The database has no free connection"

            # The same id for another run is a mistake, and another window may not send.
            other = await project.start(runner, SPEC)
            moved = TestReport(report.id, other, report.values, [])
            assert await refusal(diagnoser.report(project.user_id, WINDOW, 30, moved)) == (409, "other_run")
            again = report_of(run_id, now)
            assert await refusal(diagnoser.report(project.user_id, "window-5678", 30, again)) == (409, "other_window")
            await delete_evidence(project.engine, run_id)
            assert await refusal(diagnoser.report(project.user_id, WINDOW, 30, again)) == (409, "evidence_deleted")

    asyncio.run(scenario())


def test_a_report_from_ci_comes_long_after_the_run_and_from_anybody(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner, diagnosing(runner) as diagnoser:
            run_id = await project.start(runner, SPEC)
            async with project.engine.connect() as connection:
                now = await database_time(connection)
            await project.execute("UPDATE runs SET status = 'failed', finished_at = now() - interval '9 days'")
            report = report_of(run_id, now)
            assert await refusal(diagnoser.report(project.user_id, WINDOW, 30, report)) == (409, "run_ended")
            session_id = await diagnoser.report(project.user_id, None, 30, report)
            assert session_id is not None
            assert await diagnoser.report(project.user_id, None, 30, report) == session_id
            await diagnoser.idle()
            [session] = await rows(project, debug_sessions)
            assert (session["started_by"], session["status"]) == (project.user_id, "diagnosed")

            await delete_evidence(project.engine, run_id)
            again = report_of(run_id, now)
            assert await refusal(diagnoser.report(project.user_id, None, 30, again)) == (409, "evidence_deleted")
            assert await refusal(diagnoser.report(project.user_id, None, 30, report_of(str(uuid4()), now))) == (
                404,
                "not_found",
            )

    asyncio.run(scenario())


def test_only_tests_that_passed_open_no_session(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner, diagnosing(runner) as diagnoser:
            run_id = await project.start(runner, SPEC)
            async with project.engine.connect() as connection:
                now = await database_time(connection)
            good = {"failed": 0, "exit_code": 0, "command": None}
            fine = TestReport(str(uuid4()), run_id, report_of(run_id, now, **good).values, [])
            assert await diagnoser.report(project.user_id, WINDOW, 30, fine) is None
            [test_run] = await rows(project, test_runs)
            assert test_run["expires_at"] is None
            for bad in ({"passed": 0}, {"exit_code": 1}, {"broken": 1}, {"problem": "There is no report."}):
                report = report_of(run_id, now, **{**good, **bad})
                assert await diagnoser.report(project.user_id, WINDOW, 30, report) is not None
            await diagnoser.idle()

    asyncio.run(scenario())


def test_a_person_rates_and_closes(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner, diagnosing(runner) as diagnoser:
            run_id = await project.start(runner, SPEC)
            test_run_id = await failed_tests(project, run_id)
            session_id = await diagnoser.request(NewSession(run_id, "person", test_run_id=test_run_id))
            await diagnoser.idle()
            [diagnosis] = await rows(project, diagnoses)
            me = project.user_id
            await diagnoser.rate(session_id, diagnosis["id"], me, "right", 0)
            [diagnosis] = await rows(project, diagnoses)
            assert (diagnosis["verdict"], diagnosis["right_cause"], diagnosis["rated_by"]) == ("right", 0, me)
            await diagnoser.rate(session_id, diagnosis["id"], me, None, None)
            [diagnosis] = await rows(project, diagnoses)
            assert (diagnosis["verdict"], diagnosis["rated_by"], diagnosis["rated_at"]) == (None, None, None)
            too_many = diagnoser.rate(session_id, diagnosis["id"], me, "right", 99)
            assert await refusal(too_many) == (400, "invalid_request")
            assert await refusal(diagnoser.rate(session_id, str(uuid4()), me, "wrong", None)) == (404, "not_found")

            await diagnoser.close_one(session_id, me, "resolved", "Released the client.")
            [session] = await rows(project, debug_sessions)
            assert (session["status"], session["closed_by"], session["resolution"]) == (
                "resolved",
                me,
                "Released the client.",
            )
            again = diagnoser.close_one(session_id, me, "dismissed", None)
            assert await refusal(again) == (409, "session_closed")
            unknown = NewSession(run_id, "person", test_run_id=str(uuid4()))
            assert await refusal(diagnoser.request(unknown)) == (404, "not_found")

    asyncio.run(scenario())
