"""POST /catalog/import: what a repository defines becomes the project's repository agents and skills."""

from collections.abc import Iterator
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from workflow_specs import agent, in_a_row

from app.catalog.imports import REMOVED_ISSUE
from app.config import load_config
from app.main import create_app
from app.security import TOKEN_HEADER

TOKEN = "secret-token"


def entry(slug: str, **changes: Any) -> dict[str, Any]:
    return {
        "slug": slug,
        "name": slug,
        "instructions": "Do it.",
        "sourcePath": f".claude/agents/{slug}.md",
        "contentHash": "hash-1",
        "stage": "any",
        **changes,
    }


def skill(slug: str, **changes: Any) -> dict[str, Any]:
    body = entry(slug, **changes)
    del body["stage"]
    return body


class Project:
    def __init__(self, database: str, client: TestClient) -> None:
        self.db = psycopg.connect(database, autocommit=True, row_factory=dict_row)
        self.client = client
        org = self.add("INSERT INTO organizations (name, slug) VALUES ('O', 'o')")
        self.id = self.add("INSERT INTO projects (org_id, key, name) VALUES (%s, 'DEMO', 'P')", org)
        self.add("INSERT INTO agents (slug, source, name, stage) VALUES ('planner', 'builtin', 'Planner', 'plan')")

    def add(self, statement: str, *values: Any) -> str:
        row = self.db.execute(f"{statement} RETURNING id".encode(), values).fetchone()
        assert row is not None
        return str(row["id"])

    def rows(self, statement: str, *values: Any) -> list[dict[str, Any]]:
        return self.db.execute(statement.encode(), values).fetchall()

    def found(self, branch: str | None = "main", **definitions: list[dict[str, Any]]) -> dict[str, int]:
        body = {"projectId": self.id, "branch": branch, **definitions}
        response = self.client.post("/catalog/import", json=body, headers={TOKEN_HEADER: TOKEN})
        assert response.status_code == 200, response.text
        answer: dict[str, int] = response.json()
        return answer

    def agents(self) -> list[dict[str, Any]]:
        return self.rows(
            "SELECT a.slug, a.branch, a.issues, a.instructions, p.enabled FROM agents a "
            "JOIN project_agents p ON p.agent_id = a.id WHERE a.source = 'repository' ORDER BY a.slug"
        )

    def use(self, agent_slug: str) -> None:
        spec = in_a_row(agent("plan", agentSlug=agent_slug)).model_dump(mode="json", by_alias=True)
        self.add("INSERT INTO workflows (project_id, name, spec) VALUES (%s, 'W', %s)", self.id, Jsonb(spec))


@pytest.fixture
def project(database: str) -> Iterator[Project]:
    env = {"DATABASE_URL": database, "ORCHESTRATOR_TOKEN": TOKEN, "AUTH_MODE": "dev", "NODE_ENV": "test"}
    with TestClient(create_app(load_config(env))) as client:
        catalog = Project(database, client)
        with catalog.db:
            yield catalog


def test_adds_entries_and_switches_on_the_ones_without_problems(project: Project) -> None:
    stats = project.found(
        agents=[entry("builder"), entry("vague", issues=["The description is missing."])],
        skills=[skill("deploy")],
    )

    assert stats == {"agents": 2, "skills": 1, "added": 3, "updated": 0, "removed": 0}
    assert [(row["slug"], row["enabled"]) for row in project.agents()] == [("builder", True), ("vague", False)]
    assert project.rows("SELECT slug, branch, source FROM skills") == [
        {"slug": "deploy", "branch": "main", "source": "repository"}
    ]


def test_updates_what_changed_and_keeps_the_switch(project: Project) -> None:
    project.found(agents=[entry("builder")])
    project.db.execute("UPDATE project_agents SET enabled = false")

    assert project.found(agents=[entry("builder")])["updated"] == 0
    changed = entry("builder", instructions="New.", contentHash="hash-2")
    assert project.found("trunk", agents=[changed])["updated"] == 1

    [row] = project.agents()
    assert (row["instructions"], row["branch"], row["enabled"]) == ("New.", "trunk", False)


def test_leaves_the_slugs_of_the_platform_alone(project: Project) -> None:
    project.add(
        "INSERT INTO agents (slug, source, project_id, name, stage) "
        "VALUES ('helper', 'platform', %s, 'Helper', 'plan')",
        project.id,
    )

    project.found(agents=[entry("planner"), entry("helper"), entry("repo-helper")])

    assert [row["slug"] for row in project.agents()] == ["repo-helper", "repo-helper-2", "repo-planner"]


def test_removes_what_is_gone_unless_a_workflow_uses_it(project: Project) -> None:
    project.found(agents=[entry("builder"), entry("unused")], skills=[skill("deploy")])
    project.use("builder")

    stats = project.found(None)

    assert stats == {"agents": 0, "skills": 0, "added": 0, "updated": 0, "removed": 3}
    [kept] = project.agents()
    assert (kept["slug"], kept["issues"]) == ("builder", [REMOVED_ISSUE])
    assert project.rows("SELECT id FROM skills") == []
    assert project.found(None)["removed"] == 0


def test_refuses_other_callers_and_unknown_projects(project: Project) -> None:
    body = {"projectId": project.id, "branch": "main"}
    assert project.client.post("/catalog/import", json=body).status_code == 401
    unknown = {"projectId": str(uuid4()), "branch": "main"}
    response = project.client.post("/catalog/import", json=unknown, headers={TOKEN_HEADER: TOKEN})
    assert response.status_code == 404
    homeless = {"projectId": project.id, "branch": None, "agents": [entry("builder")]}
    response = project.client.post("/catalog/import", json=homeless, headers={TOKEN_HEADER: TOKEN})
    assert response.status_code == 400
