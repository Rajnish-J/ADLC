"""The run routes, called the way the gateway calls them, and the reports it gets back."""

import json
import threading
import time
from collections.abc import Callable, Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient
from live_runs import CHECKS, WINDOW
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from workflow_specs import agent, in_a_row, node

from app.config import load_config
from app.main import create_app
from app.security import TOKEN_HEADER, USER_HEADER

TOKEN = "secret-token"
NOBODY = "0b6f3c1e-5d0a-4f4e-9a52-2f7c7f0e8a11"


def until(done: Callable[[], Any], seconds: float = 30) -> Any:
    end = time.monotonic() + seconds
    while not (result := done()):
        assert time.monotonic() < end, "It took too long."
        time.sleep(0.02)
    return result


class Gateway(HTTPServer):
    """Stands in for the API, and keeps what it is told."""

    def __init__(self) -> None:
        self.told: list[tuple[str, dict[str, Any]]] = []
        gateway = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                assert self.headers[TOKEN_HEADER] == TOKEN
                body = json.loads(self.rfile.read(int(self.headers["content-length"])))
                gateway.told.append((self.path, body))
                self.send_response(204)
                self.end_headers()

            def log_message(self, format: str, *args: Any) -> None:
                pass

        super().__init__(("127.0.0.1", 0), Handler)


@pytest.fixture
def gateway() -> Iterator[Gateway]:
    server = Gateway()
    thread = threading.Thread(target=server.serve_forever)
    thread.start()
    yield server
    server.shutdown()
    thread.join()
    server.server_close()


class Service:
    def __init__(self, database: str, api_url: str) -> None:
        self.db = psycopg.connect(database, autocommit=True, row_factory=dict_row)
        self.config = load_config({"DATABASE_URL": database, "ORCHESTRATOR_TOKEN": TOKEN, "API_URL": api_url})
        self.app = create_app(self.config)
        self.user_id = NOBODY

    def one(self, statement: str, *values: Any) -> dict[str, Any]:
        row = self.db.execute(statement.encode(), values).fetchone()
        assert row is not None
        return row

    def prepare(self, spec: Any) -> dict[str, Any]:
        """A project with a workflow, and the body that starts it."""
        org = self.one("INSERT INTO organizations (name, slug) VALUES ('O', 'o') RETURNING id")["id"]
        user = "INSERT INTO users (org_id, email, display_name) VALUES (%s, 'a@example.com', 'A') RETURNING id"
        self.user_id = str(self.one(user, org)["id"])
        window = (
            "INSERT INTO harness_windows (user_id, client_id, harnesses, features)"
            " VALUES (%s, %s, '{claude-code,copilot}', '{checks,git}')"
        )
        self.db.execute(window, (self.user_id, WINDOW))
        project = self.one("INSERT INTO projects (org_id, key, name) VALUES (%s, 'DEMO', 'D') RETURNING id", org)["id"]
        body = Jsonb(spec.model_dump(mode="json", by_alias=True, exclude={"nodes": {"__all__": {"position"}}}))
        insert = "INSERT INTO workflows (project_id, name, spec) VALUES (%s, 'W', %s) RETURNING id"
        workflow = self.one(insert, project, body)["id"]
        empty = {"storyId": None, "taskId": None, "model": None, "clientId": None}
        return {
            **empty,
            "projectId": str(project),
            "workflowId": str(workflow),
            "harness": "copilot",
            "prompt": "Fix it",
        }

    def post(self, client: TestClient, path: str, body: Any) -> Any:
        return client.post(path, json=body, headers={TOKEN_HEADER: TOKEN, USER_HEADER: self.user_id})

    def status(self, run_id: str) -> str:
        return str(self.one("SELECT status FROM runs WHERE id = %s", run_id)["status"])


ASK = in_a_row(node("ask", "approval", question="Merge it?"))


def test_the_gateway_takes_a_run_through_a_restart(database: str, gateway: Gateway) -> None:
    service = Service(database, f"http://127.0.0.1:{gateway.server_port}")
    body = service.prepare(ASK)
    with TestClient(service.app) as client:
        until(service.app.state.runtime.ready.is_set)
        started = service.post(client, "/runs", body)
        assert started.status_code == 201
        run_id = started.json()["runId"]
        assert service.post(client, f"/runs/{run_id}/claim", {"clientId": WINDOW}).status_code == 204
        until(lambda: service.status(run_id) == "awaiting_approval")

    with TestClient(create_app(service.config)) as client:
        until(client.app.state.runtime.ready.is_set)  # type: ignore[attr-defined]
        decision = {"stepId": "ask-1", "approved": True, "comment": None}
        assert service.post(client, f"/runs/{run_id}/approval", decision).status_code == 204
        until(lambda: service.status(run_id) == "completed")
        refused = service.post(client, f"/runs/{run_id}/cancel", {"reason": None})
        assert (refused.status_code, refused.json()["error"]) == (409, "run_ended")

        path = f"/internal/runs/{run_id}/changed"
        until(lambda: (path, {"action": "completed"}) in gateway.told)
        assert gateway.told == [
            (path, {"action": "started", "stepId": "ask-1"}),
            (path, {"action": "awaiting_approval"}),
            (path, {"action": "decided", "stepId": "ask-1"}),
            (path, {"action": "completed", "stepId": "ask-1"}),
            (path, {"action": "completed"}),
        ]
    service.db.close()


def test_a_gateway_that_is_down_does_not_hold_up_a_run(database: str) -> None:
    service = Service(database, "http://127.0.0.1:1")
    body = service.prepare(in_a_row(node("gate", "gate")))
    with TestClient(service.app) as client:
        until(service.app.state.runtime.ready.is_set)
        run_id = service.post(client, "/runs", body).json()["runId"]
        service.post(client, f"/runs/{run_id}/claim", {"clientId": WINDOW})
        # No agent step came before the gate, so there is nothing to judge, and such a gate never passes.
        until(lambda: service.status(run_id) == "failed")
    assert service.one("SELECT error FROM runs")["error"].startswith(
        '"Gate" did not pass: task_adherence: The step produced no output'
    )
    service.db.close()


def test_an_agent_step_waits_until_the_run_is_cancelled(database: str) -> None:
    service = Service(database, "http://127.0.0.1:1")
    body = service.prepare(in_a_row(agent("work")))
    service.db.execute("INSERT INTO agents (slug, source, name, stage) VALUES ('planner', 'builtin', 'P', 'design')")
    service.db.execute(
        "INSERT INTO project_agents (project_id, agent_id) SELECT projects.id, agents.id FROM projects, agents"
    )
    with TestClient(service.app) as client:
        until(service.app.state.runtime.ready.is_set)
        run_id = service.post(client, "/runs", body).json()["runId"]
        service.post(client, f"/runs/{run_id}/claim", {"clientId": WINDOW})
        steps = "SELECT count(*) AS steps FROM run_steps WHERE status = 'running'"
        until(lambda: service.one(steps)["steps"] == 1)
        assert service.status(run_id) == "running"
        assert service.post(client, f"/runs/{run_id}/cancel", {"reason": "Not needed"}).status_code == 204
        assert service.status(run_id) == "cancelled"
    service.db.close()


def test_a_window_carries_a_run_out(database: str) -> None:
    service = Service(database, "http://127.0.0.1:1")
    body = service.prepare(in_a_row(agent("work")))
    service.db.execute("DELETE FROM harness_windows")
    service.db.execute("INSERT INTO agents (slug, source, name, stage) VALUES ('planner', 'builtin', 'P', 'design')")
    service.db.execute(
        "INSERT INTO project_agents (project_id, agent_id) SELECT projects.id, agents.id FROM projects, agents"
    )
    with TestClient(service.app) as client:
        until(service.app.state.runtime.ready.is_set)
        refused = service.post(client, "/runs", body)
        assert (refused.status_code, refused.json()["error"]) == (409, "missing_harnesses")
        assert refused.json()["details"] == {"missing": ["copilot"]}

        headers = {TOKEN_HEADER: TOKEN, USER_HEADER: service.user_id}
        window = f"/harness-windows/{WINDOW}"
        opened = {"harnesses": ["copilot"], "features": ["checks", "git"]}
        assert client.put(window, json=opened, headers=headers).status_code == 204
        run_id = service.post(client, "/runs", body).json()["runId"]
        assert service.post(client, f"/runs/{run_id}/claim", {"clientId": WINDOW}).status_code == 204

        asked = {"clientId": WINDOW, "harness": "copilot"}
        found = until(
            lambda: (
                (answer := service.post(client, f"/runs/{run_id}/next", asked).json())["status"] != "wait" and answer
            )
        )
        assert found["assignment"]["task"] == "Fix it"
        path = f"/runs/{run_id}/assignments/{found['assignment']['id']}/submit"
        done = {
            "clientId": WINDOW,
            "output": "Fixed",
            "skillsUsed": [{"slug": "tdd", "evidence": "declared"}],
            "changedFiles": ["a.py"],
            "toolCalls": 2,
            "tokensIn": 5,
            "tokensOut": 6,
            "checks": CHECKS,
        }
        assert service.post(client, path, done).status_code == 204
        until(lambda: service.status(run_id) == "completed")
        step = service.one("SELECT output, tool_calls, changed_files FROM run_steps")
        assert step == {"output": "Fixed", "tool_calls": 2, "changed_files": ["a.py"]}
        assert client.delete(window, headers=headers).status_code == 204
        assert service.post(client, "/runs", body).status_code == 409
    service.db.close()


def test_the_run_service_retries_until_the_database_is_there(database: str, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.runs.runtime.RETRY_SECONDS", 0.05)
    service = Service(database, "http://127.0.0.1:1")
    service.db.execute("ALTER SCHEMA orchestrator RENAME TO elsewhere")  # As before the first migration.
    with TestClient(service.app) as client:
        time.sleep(0.5)
        refused = service.post(client, f"/runs/{NOBODY}/cancel", {})
        assert (refused.status_code, refused.json()["error"]) == (503, "starting")
        assert client.get("/health").status_code == 200
        service.db.execute("ALTER SCHEMA elsewhere RENAME TO orchestrator")
        until(service.app.state.runtime.ready.is_set)
        assert service.post(client, f"/runs/{NOBODY}/cancel", {}).status_code == 404
    service.db.close()
