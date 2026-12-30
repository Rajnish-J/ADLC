"""The rules in a real Postgres: where they come from, what they keep, and who answers what they ask."""

import asyncio
import json
from typing import Any
from uuid import uuid4

from live_runs import CHECKS, Project, project_in
from sqlalchemy import insert, select, text
from test_harness_db import DONE_WORK, hand_in, refusal, service, take
from workflow_specs import agent, in_a_row, node, otherwise, when, workflow

from app.db.tables import guidelines, policies, policy_results, run_evaluations, run_events, users
from app.gates.policy import DEFAULT_POLICY, EvaluatorRule, GatePolicy
from app.harness.assignments import HarnessHooks
from app.policies.rules import SECRETS_RULE
from app.runs.runner import Runner
from app.runs.sweeper import sweep

TWO = in_a_row(agent("build"), agent("check"))
ONE = in_a_row(agent("build"))


def protects(path: str, effect: str = "block") -> dict[str, Any]:
    return {"id": str(uuid4()), "kind": "protected_paths", "effect": effect, "paths": [path]}


def changed(*paths: str, digest: str = "d1", **more: Any) -> dict[str, Any]:
    files = [{"path": path, "oldPath": None, "digest": digest} for path in paths]
    return {**DONE_WORK, "checks": {**CHECKS, "files": files, "fileCount": len(files), **more}}


async def set_rules(project: Project, *rules: dict[str, Any], own: bool = False) -> None:
    owner = project.user_id if own else None
    async with project.engine.begin() as connection:
        await connection.execute(
            insert(policies).values(project_id=project.id, user_id=owner, rules=list(rules), version=4)
        )


async def results(project: Project, run_id: str) -> list[dict[str, Any]]:
    query = select(policy_results).where(policy_results.c.run_id == run_id).order_by(policy_results.c.created_at)
    async with project.engine.connect() as connection:
        return [dict(row) for row in (await connection.execute(query)).mappings()]


async def work(project: Project, runner: Runner, run_id: str, result: dict[str, Any]) -> dict[str, Any]:
    step: dict[str, Any] = (await take(project, runner, run_id))["assignment"]
    await hand_in(project, runner, run_id, step["id"], result)
    return step


def test_a_protected_path_stops_the_run_and_the_rule_is_kept_as_it_was(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            rule = protects("db/")
            await set_rules(project, rule)
            run_id = await project.start(runner, TWO)
            await work(project, runner, run_id, {**changed("db/1.sql"), "output": "I changed no protected file"})
            run = await project.run(run_id)
            assert run["status"] == "failed"
            assert run["error"] == '"Build" was stopped by a rule. Protected paths (rule of the project): db/1.sql.'
            assert await project.steps(run_id) == [("build-1", "blocked")]

            kept = {row["rule_id"]: row for row in await results(project, run_id)}
            assert set(kept) == {SECRETS_RULE["id"], rule["id"]}
            assert kept[SECRETS_RULE["id"]]["outcome"] == "ok"
            row = kept[rule["id"]]
            assert (row["step_id"], row["layer"], row["version"], row["rule"]) == ("build-1", "project", 4, rule)
            assert (row["outcome"], row["count"], row["decision"]) == ("found", 1, None)

    asyncio.run(scenario())


def test_work_without_checks_is_stopped(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            run_id = await project.start(runner, ONE)
            await work(project, runner, run_id, {"output": "Built it"})
            run = await project.run(run_id)
            assert run["status"] == "failed"
            assert "Secrets (holds everywhere): Not checked: VS Code did not tell what changed." in run["error"]

    asyncio.run(scenario())


def test_an_approval_holds_for_the_same_files_for_the_rest_of_the_run(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            await set_rules(project, protects("db/", "approval"))
            run_id = await project.start(runner, in_a_row(agent("a"), agent("b"), agent("c")))
            await work(project, runner, run_id, changed("db/1.sql"))
            run = await project.run(run_id)
            asked = run["pending_approval"]
            assert (run["status"], asked["stepId"], asked["kind"]) == ("awaiting_approval", "a-1", "policy")
            assert asked["answeredBy"] == "lead"
            assert await project.steps(run_id) == [("a-1", "running")]

            # What waits for a person is not handed in again, and not answered as if it were a plan.
            await sweep(runner)
            await runner.idle()
            plan = runner.decide(project.user_id, run_id, "a-1", True, None, "plan")
            assert await refusal(plan) == (409, "not_waiting")
            assert (await project.run(run_id))["status"] == "awaiting_approval"

            await runner.decide(project.user_id, run_id, "a-1", True, None, "policy")
            await runner.idle()
            await work(project, runner, run_id, changed("db/1.sql"))  # The same file, as it was approved.
            assert (await project.run(run_id))["status"] == "running"
            await work(project, runner, run_id, changed("db/1.sql", digest="d2"))
            assert (await project.run(run_id))["pending_approval"]["stepId"] == "c-1"
            await runner.decide(project.user_id, run_id, "c-1", False, "Not this table")
            await runner.idle()
            run = await project.run(run_id)
            assert run["error"] == 'What the rules found in "C" was not approved: Not this table'

            rows = [row for row in await results(project, run_id) if row["rule"]["kind"] == "protected_paths"]
            assert [(row["step_id"], row["decision"]) for row in rows] == [
                ("a-1", "approved"),
                ("b-1", "approved"),
                ("c-1", "rejected"),
            ]
            assert all(str(row["decided_by"]) == project.user_id and row["decided_at"] for row in rows)
            query = select(run_events.c.data).where(
                run_events.c.run_id == run_id, run_events.c.type == "approval.decided"
            )
            async with project.engine.connect() as connection:
                decided = [row.data for row in await connection.execute(query)]
            assert [(item["kind"], item["approved"]) for item in decided] == [("policy", True), ("policy", False)]

    asyncio.run(scenario())


def test_a_person_can_only_be_stricter_and_answers_their_own_rules(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            theirs = protects("db/")
            await set_rules(project, theirs)
            # The same rule, but milder, and one of their own.
            await set_rules(project, {**theirs, "effect": "note"}, protects("web/", "approval"), own=True)
            run_id = await project.start(runner, ONE)
            await work(project, runner, run_id, changed("web/a.ts"))
            assert (await project.run(run_id))["pending_approval"]["answeredBy"] == "starter"

            second = await project.start(runner, ONE)
            await work(project, runner, second, changed("db/1.sql"))
            assert (await project.run(second))["status"] == "failed"

    asyncio.run(scenario())


def test_the_rules_of_someone_else_do_not_hold(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            async with project.engine.begin() as connection:
                org = (await connection.execute(text("SELECT org_id FROM projects"))).scalar_one()
                person = insert(users).values(org_id=org, email="b@example.com", display_name="B")
                other = (await connection.execute(person.returning(users.c.id))).scalar_one()
                row = {"project_id": project.id, "user_id": other}
                await connection.execute(insert(policies).values(**row, rules=[protects("db/")]))
                await connection.execute(insert(guidelines).values(**row, text="Speak French"))
            run_id = await project.start(runner, ONE)
            step = await work(project, runner, run_id, changed("db/1.sql"))
            assert "guidelines" not in step
            assert (await project.run(run_id))["status"] == "completed"

    asyncio.run(scenario())


def test_a_step_brings_the_guidelines_and_the_rules_as_they_are_now(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            async with project.engine.begin() as connection:
                own = {"project_id": project.id, "user_id": project.user_id, "text": "Small steps"}
                await connection.execute(insert(guidelines).values(project_id=project.id, text="  Use our logger\n"))
                await connection.execute(insert(guidelines).values(**own))
            run_id = await project.start(runner, ONE)
            rule = protects("db/")
            await set_rules(project, rule)  # After the step was made.
            step = (await take(project, runner, run_id))["assignment"]
            assert step["guidelines"] == {"project": "Use our logger", "person": "Small steps"}
            assert step["rules"] == [{"layer": "project", "rule": rule}]

    asyncio.run(scenario())


def test_an_exception_holds_until_its_end(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            rule = protects("db/")
            await set_rules(project, rule)
            await project.execute(
                "INSERT INTO policy_exceptions (project_id, rule_id, kind, path, reason, expires_at)"
                " VALUES (:project, :rule, 'protected_paths', 'db/1.sql', 'Agreed', now() + interval '1 day')",
                project=project.id,
                rule=rule["id"],
            )

            async def status() -> str:
                run_id = await project.start(runner, ONE)
                await work(project, runner, run_id, changed("db/1.sql"))
                return str((await project.run(run_id))["status"])

            assert await status() == "completed"
            await project.execute("UPDATE policy_exceptions SET expires_at = now()")
            assert await status() == "failed"
            await project.execute("UPDATE policy_exceptions SET expires_at = now() + interval '1 day'")
            assert await status() == "completed"
            await project.execute("UPDATE policy_exceptions SET ended_at = now()")
            assert await status() == "failed"

    asyncio.run(scenario())


def test_the_end_of_a_run_is_checked_and_can_be_approved(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            checks = {"kind": "required_checks", "checks": ["tests_green"]}
            await set_rules(project, {"id": str(uuid4()), "effect": "approval", **checks})
            run_id = await project.start(runner, ONE)
            await work(project, runner, run_id, DONE_WORK)
            asked = (await project.run(run_id))["pending_approval"]
            assert (asked["stepId"], asked["kind"]) == ("run-end", "policy")
            assert "The tests have to be green at the end." in asked["context"]
            await runner.decide(project.user_id, run_id, "run-end", True, None)
            await runner.idle()
            assert (await project.run(run_id))["status"] == "completed"
            [row] = [row for row in await results(project, run_id) if row["step_id"] is None]
            assert (row["outcome"], row["decision"]) == ("found", "approved")

    asyncio.run(scenario())


def test_a_person_who_approved_in_the_run_counts_at_the_end(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            checks = {"kind": "required_checks", "checks": ["person_approved"]}
            await set_rules(project, {"id": str(uuid4()), "effect": "block", **checks})
            run_id = await project.start(runner, in_a_row(node("ask", "approval", question="Merge it?")))
            await runner.decide(project.user_id, run_id, "ask-1", True, None)
            await runner.idle()
            assert (await project.run(run_id))["status"] == "completed"

            second = await project.start(runner, ONE)
            await work(project, runner, second, DONE_WORK)
            run = await project.run(second)
            assert (run["status"], "No person approved anything in this run." in run["error"]) == ("failed", True)

    asyncio.run(scenario())


def test_no_value_of_a_secret_can_be_handed_in(database: str) -> None:
    """The shape of a finding has no place for it, and a run that is stopped names only the place."""

    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            run_id = await project.start(runner, ONE)
            found = {"path": "a.ts", "line": 3, "kind": "github-token", "text": None, "fingerprint": "f1"}
            scans = [{"scan": "secrets", "problem": None, "findings": [found], "count": 1}, *CHECKS["scans"][1:]]
            await work(project, runner, run_id, changed("a.ts", scans=scans))
            run = await project.run(run_id)
            assert run["error"] == '"Build" was stopped by a rule. Secrets (holds everywhere): a.ts:3: github token.'
            assert "f1" not in json.dumps(run["error"])

    asyncio.run(scenario())


def test_a_gate_sends_the_run_back_for_a_risky_change(database: str) -> None:
    async def scenario() -> None:
        only_rules = (EvaluatorRule(name="security_checks", required=True),)
        policy = GatePolicy(steps={**DEFAULT_POLICY.steps, "implement": only_rules})
        loop = workflow(
            [
                agent("build"),
                node("gate", "gate", outputVar="Local.Gate"),
                when("failed", "Not(Local.Gate.pass)"),
                otherwise("passed"),
                node("again", "goto", targetId="build"),
            ],
            "start build gate failed again",
            "gate passed done",
        )
        async with project_in(database) as project, service(database) as runner:
            runner.hooks = lambda run_id: HarnessHooks(runner.engine, run_id, policy)
            run_id = await project.start(runner, loop)
            found = {
                "path": "a.test.ts",
                "line": 4,
                "kind": "skipped-test",
                "text": None,
                "fingerprint": "skipped-test",
            }
            scans = [*CHECKS["scans"][:2], {"scan": "risky_changes", "problem": None, "findings": [found], "count": 1}]
            await work(project, runner, run_id, changed("a.test.ts", scans=scans))
            step = (await take(project, runner, run_id))["assignment"]
            assert "A gate that looks at the rules of the project sent the run back" in step["findings"]
            assert "a.test.ts:4: skipped test" in step["findings"]
            await work(project, runner, run_id, changed("a.test.ts"))
            assert (await project.run(run_id))["status"] == "completed"
            query = select(run_evaluations).order_by(run_evaluations.c.step_id)
            async with project.engine.connect() as connection:
                rows = [dict(row) for row in (await connection.execute(query)).mappings()]
            assert [(row["evaluator"], row["score"], row["pass"]) for row in rows] == [
                ("security_checks", None, False),
                ("security_checks", None, True),
            ]
            assert rows[0]["details"] == {"stage": "implement", "checked": True}

    asyncio.run(scenario())
