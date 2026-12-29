"""Evidence of a run in a real Postgres: its order, who may send it, and how it goes again."""

import asyncio
import hashlib
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

import pytest
from live_runs import WINDOW, Project, process, project_in
from sqlalchemy import select, text
from workflow_specs import agent, in_a_row

from app.db.tables import run_artifacts, run_changes, run_events
from app.errors import HttpError
from app.runs.evidence import DELETED, Content, Evidence, add_evidence, delete_evidence, save_changes
from app.runs.runner import Runner
from app.runs.sweeper import sweep

SPEC = in_a_row(agent("work"))
NOBODY = "00000000-0000-4000-8000-000000000000"


def fact(path: str, output: str | None = None) -> Evidence:
    content = Content("output", output, truncated=False) if output is not None else None
    at = datetime(2026, 1, 1, tzinfo=UTC)
    return Evidence(str(uuid4()), at, "command.finished", path=path, data={"exitCode": 1}, content=content)


async def send(project: Project, run_id: str, *items: Evidence, **values: Any) -> int:
    given = {"user_id": project.user_id, "client_id": WINDOW, "keep_days": 30, **values}
    return await add_evidence(project.engine, run_id=run_id, items=list(items), **given)


async def refusal(action: Any) -> tuple[int, str]:
    with pytest.raises(HttpError) as caught:
        await action
    return caught.value.status, caught.value.code


async def log(project: Project, run_id: str) -> list[dict[str, Any]]:
    query = select(run_events).where(run_events.c.run_id == run_id).order_by(run_events.c.seq)
    async with project.engine.connect() as connection:
        return [dict(row) for row in (await connection.execute(query)).mappings()]


async def contents(project: Project) -> list[dict[str, Any]]:
    async with project.engine.connect() as connection:
        rows = (await connection.execute(select(run_artifacts).order_by(run_artifacts.c.seq))).mappings()
        return [dict(row) for row in rows]


async def cancel(project: Project, runner: Runner, run_id: str) -> None:
    await runner.cancel(project.user_id, run_id, None)
    await runner.idle()


def test_a_batch_is_stored_in_order_and_sending_it_again_adds_nothing(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:
            run_id = await project.start(runner, SPEC)
            before = await log(project, run_id)
            a, b, c = fact("a"), fact("b", "ä failed"), fact("c")
            assert await send(project, run_id, a, b) == 2
            assert await send(project, run_id, a, b) == 0
            # A batch can hold some that are known, and one twice.
            assert await send(project, run_id, b, c, c) == 1

            events = (await log(project, run_id))[len(before) :]
            assert [event["path"] for event in events] == ["a", "b", "c"]
            assert [event["seq"] for event in events] == [len(before) + i for i in range(3)]
            assert events[0]["at"] == a.at
            [artifact] = await contents(project)
            assert (artifact["seq"], artifact["content"], artifact["size"]) == (events[1]["seq"], "ä failed", 9)
            assert artifact["hash"] == hashlib.sha256("ä failed".encode()).hexdigest()
            assert 29 < (artifact["expires_at"] - datetime.now(UTC)).total_seconds() / 86_400 <= 30.01
            assert events[1]["data"] == {
                "exitCode": 1,
                "content": {"status": "kept", "artifactId": artifact["id"], "kind": "output", "truncated": False},
            }

    asyncio.run(scenario())


def test_two_batches_at_once_get_numbers_of_their_own(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:
            run_id = await project.start(runner, SPEC)
            batches = [[fact(f"{batch}-{i}") for i in range(20)] for batch in range(4)]
            assert await asyncio.gather(*(send(project, run_id, *batch) for batch in batches)) == [20] * 4
            events = [event for event in await log(project, run_id) if event["path"]]
            assert len({event["seq"] for event in events}) == 80
            for i in range(4):
                mine = [event["path"] for event in events if event["path"].startswith(f"{i}-")]
                assert mine == [item.path for item in batches[i]]

    asyncio.run(scenario())


def test_only_the_window_that_claimed_the_run_can_send(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:
            waiting = await project.request(runner, SPEC, client_id=WINDOW)
            assert await refusal(send(project, waiting, fact("a"))) == (409, "not_claimed")
            run_id = await project.start(runner, SPEC)
            assert await refusal(send(project, run_id, fact("a"), client_id="window-5678")) == (409, "other_window")
            assert await refusal(send(project, run_id, fact("a"), user_id=NOBODY)) == (403, "forbidden")
            assert await refusal(send(project, NOBODY, fact("a"))) == (404, "not_found")
            assert [event for event in await log(project, run_id) if event["path"]] == []

            # What the window could not send in time still counts for a while.
            await cancel(project, runner, run_id)
            assert await send(project, run_id, fact("late")) == 1
            await project.execute("UPDATE runs SET finished_at = now() - interval '61 minutes'")
            assert await refusal(send(project, run_id, fact("too late"))) == (409, "run_ended")

    asyncio.run(scenario())


def test_content_past_its_end_date_is_deleted_and_its_event_says_so(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:
            run_id = await project.start(runner, SPEC)
            await send(project, run_id, fact("old", "one"), fact("new", "two"), fact("none"))
            await project.execute(
                "UPDATE run_artifacts SET expires_at = now() - interval '1 second' WHERE content = 'one'"
            )
            await sweep(runner)
            await sweep(runner)

            assert [artifact["content"] for artifact in await contents(project)] == ["two"]
            old, new, none = (await log(project, run_id))[-3:]
            assert (old["path"], old["data"]["exitCode"], old["data"]["content"]["status"]) == ("old", 1, "expired")
            assert new["data"]["content"]["status"] == "kept"
            assert none["data"] == {"exitCode": 1}

    asyncio.run(scenario())


def test_deleted_evidence_leaves_the_run_and_an_event(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:
            run_id = await project.start(runner, SPEC)
            other = await project.start(runner, SPEC)
            before = await log(project, run_id)
            await send(project, run_id, fact("a", "one"), fact("b"))
            await send(project, other, fact("a", "other"))

            assert await delete_evidence(project.engine, run_id) is True
            assert await delete_evidence(project.engine, run_id) is False
            left = await log(project, run_id)
            assert left[:-1] == before
            assert (left[-1]["type"], left[-1]["data"]) == (DELETED, {})
            assert [artifact["content"] for artifact in await contents(project)] == ["other"]
            assert await refusal(send(project, run_id, fact("a"))) == (409, "evidence_deleted")
            assert await refusal(delete_evidence(project.engine, NOBODY)) == (404, "not_found")

            # The run goes on, and its log after it.
            await cancel(project, runner, run_id)
            assert (await project.run(run_id))["status"] == "cancelled"
            assert (await log(project, run_id))[-1]["type"] == "step.completed"

    asyncio.run(scenario())


def test_the_content_of_a_deleted_run_goes_with_it(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:
            run_id = await project.start(runner, SPEC)
            await send(project, run_id, fact("a", "one"))
            async with project.engine.begin() as connection:
                await connection.execute(text("DELETE FROM runs WHERE id = :id"), {"id": run_id})
            assert await contents(project) == []

    asyncio.run(scenario())


def report(**values: Any) -> dict[str, Any]:
    file = {"path": "a.ts", "oldPath": None, "status": "added", "additions": 1, "deletions": 0}
    return {
        "branch": "main",
        "base_sha": "a" * 40,
        "head_sha": None,
        "files": [{**file, "binary": False, "excluded": False}],
        "files_truncated": False,
        "additions": 1,
        "deletions": 0,
        "commits": [],
        "patch": None,
        "patch_truncated": False,
        **values,
    }


async def save(project: Project, run_id: str, **values: Any) -> None:
    given = {"user_id": project.user_id, "client_id": WINDOW, "keep_days": 7, "changes": report(), **values}
    await save_changes(project.engine, run_id=run_id, **given)


async def saved(project: Project) -> list[dict[str, Any]]:
    async with project.engine.connect() as connection:
        return [dict(row) for row in (await connection.execute(select(run_changes))).mappings()]


def test_a_report_of_changes_replaces_the_one_before(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:
            run_id = await project.start(runner, SPEC)
            await save(project, run_id, changes=report(patch="+ one"))
            [first] = await saved(project)
            assert (first["patch"], first["files"][0]["path"], first["branch"]) == ("+ one", "a.ts", "main")
            assert 6 < (first["patch_expires_at"] - datetime.now(UTC)).total_seconds() / 86_400 <= 7.01
            await save(project, run_id, changes=report(files=[], additions=5))
            [second] = await saved(project)
            assert (second["patch"], second["files"], second["additions"]) == (None, [], 5)
            assert second["patch_expires_at"] is None

            assert await refusal(save(project, run_id, client_id="window-other")) == (409, "other_window")
            assert await refusal(save(project, run_id, user_id=NOBODY)) == (403, "forbidden")

    asyncio.run(scenario())


def test_a_patch_goes_at_its_end_date_and_with_the_evidence(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:
            run_id = await project.start(runner, SPEC)
            await save(project, run_id, changes=report(patch="+ one"))
            await sweep(runner)
            assert (await saved(project))[0]["patch"] == "+ one"
            async with project.engine.begin() as connection:
                await connection.execute(text("UPDATE run_changes SET patch_expires_at = now() - interval '1 minute'"))
            await sweep(runner)
            [old] = await saved(project)
            assert (old["patch"], old["files"][0]["path"]) == (None, "a.ts")
            assert old["patch_expires_at"] is not None

            await delete_evidence(project.engine, run_id)
            assert await saved(project) == []
            assert await refusal(save(project, run_id)) == (409, "evidence_deleted")

    asyncio.run(scenario())
