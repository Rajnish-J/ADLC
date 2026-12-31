"""The catalog routes, called the way the gateway calls them, against a real database."""

from collections.abc import Iterator
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row
from workflow_specs import agent, in_a_row

from app.config import load_config
from app.main import create_app
from app.security import TOKEN_HEADER, USER_HEADER

TOKEN = "secret-token"
SKILL = {"slug": "review-rules", "name": "Review rules", "instructions": "Check the tests."}
AGENT = {"slug": "helper", "name": "Helper", "instructions": "Help.", "stage": "plan"}


def spec(slug: str = "planner", name: str = "Delivery") -> dict[str, Any]:
    built = in_a_row(agent("plan", agentSlug=slug))
    body = built.model_dump(mode="json", by_alias=True)
    for item in body["nodes"]:
        if item["position"] is None:
            del item["position"]
    return {**body, "name": name, "description": f"{name}, described"}


class Catalog:
    """An organization with the project DEMO, its owner, and the built-in agent `planner`."""

    def __init__(self, database: str, client: TestClient) -> None:
        self.db = psycopg.connect(database, autocommit=True, row_factory=dict_row)
        self.client = client
        self.org_id = self.add_org("o")
        self.project_id = self.add_project(self.org_id, "DEMO")
        self.owner = self.add_user("owner")
        self.planner_id = self.add(
            "INSERT INTO agents (slug, source, name, stage) VALUES ('planner', 'builtin', 'Planner', 'plan')"
        )

    def add(self, statement: str, *values: Any) -> str:
        row = self.db.execute(f"{statement} RETURNING id".encode(), values).fetchone()
        assert row is not None
        return str(row["id"])

    def rows(self, statement: str, *values: Any) -> list[dict[str, Any]]:
        return self.db.execute(statement.encode(), values).fetchall()

    def one(self, table: str, id: str) -> dict[str, Any]:
        [row] = self.rows(f"SELECT * FROM {table} WHERE id = %s", id)
        return row

    def add_org(self, slug: str) -> str:
        return self.add("INSERT INTO organizations (name, slug) VALUES ('O', %s)", slug)

    def add_project(self, org_id: str, key: str) -> str:
        return self.add("INSERT INTO projects (org_id, key, name) VALUES (%s, %s, 'P')", org_id, key)

    def add_user(self, role: str | None, *, org_role: str = "member", org_id: str | None = None) -> str:
        """A user with that role in DEMO, or with none."""
        user_id = self.add(
            "INSERT INTO users (org_id, email, display_name, org_role) VALUES (%s, %s, 'U', %s)",
            org_id or self.org_id,
            f"{uuid4().hex}@example.com",
            org_role,
        )
        if role is not None:
            self.db.execute(
                "INSERT INTO project_members (project_id, user_id, role) VALUES (%s, %s, %s)",
                (self.project_id, user_id, role),
            )
        return user_id

    def send(
        self, method: str, path: str, body: dict[str, Any], *, user: str | None = None, project: str | None = None
    ) -> Any:
        headers = {TOKEN_HEADER: TOKEN, USER_HEADER: user or self.owner}
        json = {"projectId": project or self.project_id, **body}
        return self.client.request(method, f"/catalog{path}", json=json, headers=headers)

    def create(self, kind: str, body: dict[str, Any], **who: Any) -> str:
        answer = self.send("POST", f"/{kind}", body, **who)
        assert answer.status_code == 201, answer.text
        return str(answer.json()["id"])

    def change(self, path: str, body: dict[str, Any], method: str = "PATCH") -> None:
        answer = self.send(method, path, body)
        assert answer.status_code == 204, answer.text

    def refused(self, status: int, code: str, method: str, path: str, body: dict[str, Any], **who: Any) -> Any:
        answer = self.send(method, path, body, **who)
        assert (answer.status_code, answer.json()["error"]) == (status, code), answer.text
        return answer.json()

    def everything(self) -> list[list[dict[str, Any]]]:
        """To show that a refused call wrote nothing."""
        return [
            self.rows(f"SELECT * FROM {table} ORDER BY 1, 2")
            for table in ("agents", "skills", "workflows", "project_agents")
        ]


@pytest.fixture
def catalog(database: str) -> Iterator[Catalog]:
    config = load_config({"DATABASE_URL": database, "ORCHESTRATOR_TOKEN": TOKEN, "API_URL": "http://127.0.0.1:1"})
    with TestClient(create_app(config)) as client:
        made = Catalog(database, client)
        try:
            yield made
        finally:
            made.db.close()


def test_creates_a_platform_agent_that_is_on_for_its_project(catalog: Catalog) -> None:
    id = catalog.create("agents", {**AGENT, "tools": ["read_files"], "minProjectRole": "lead", "name": "  Helper "})

    row = catalog.one("agents", id)
    assert (row["source"], str(row["project_id"]), row["name"]) == ("platform", catalog.project_id, "Helper")
    assert (row["stage"], row["execution_target"], row["tools"]) == ("plan", "local", ["read_files"])
    assert (row["min_project_role"], row["model"], row["description"]) == ("lead", None, "")
    [enabled] = catalog.rows("SELECT enabled FROM project_agents WHERE agent_id = %s", id)
    assert enabled["enabled"] is True


def test_changes_only_what_was_sent(catalog: Catalog) -> None:
    id = catalog.create("agents", {**AGENT, "model": "small", "minProjectRole": "lead"})

    catalog.change(f"/agents/{id}", {"instructions": "Help more.", "model": None, "executionTarget": "server"})

    row = catalog.one("agents", id)
    assert (row["instructions"], row["model"], row["execution_target"]) == ("Help more.", None, "server")
    assert (row["name"], row["min_project_role"], row["slug"]) == ("Helper", "lead", "helper")


def test_creates_and_changes_a_skill(catalog: Catalog) -> None:
    id = catalog.create("skills", SKILL)

    catalog.change(f"/skills/{id}", {"description": "For reviews"})

    row = catalog.one("skills", id)
    assert (row["source"], row["slug"], row["description"]) == ("platform", "review-rules", "For reviews")
    assert row["instructions"] == "Check the tests."


def test_turns_any_visible_agent_on_and_off(catalog: Catalog) -> None:
    path = f"/agents/{catalog.planner_id}/enabled"
    query = "SELECT enabled FROM project_agents WHERE agent_id = %s"

    catalog.change(path, {"enabled": False}, "PUT")
    assert catalog.rows(query, catalog.planner_id) == [{"enabled": False}]

    catalog.change(path, {"enabled": True}, "PUT")
    assert catalog.rows(query, catalog.planner_id) == [{"enabled": True}]


@pytest.mark.parametrize("kind, body", [("agents", AGENT), ("skills", SKILL)])
def test_refuses_a_slug_the_project_has_taken(catalog: Catalog, kind: str, body: dict[str, Any]) -> None:
    catalog.create(kind, body)
    before = catalog.everything()

    catalog.refused(409, "slug_taken", "POST", f"/{kind}", body)

    assert catalog.everything() == before


def test_a_project_may_use_the_slug_of_a_built_in_entry(catalog: Catalog) -> None:
    catalog.create("agents", {**AGENT, "slug": "planner"})


def test_creates_a_workflow_named_by_its_spec(catalog: Catalog) -> None:
    id = catalog.create("workflows", {"spec": spec()})

    row = catalog.one("workflows", id)
    assert (row["name"], row["description"], row["version"]) == ("Delivery", "Delivery, described", 1)
    assert (str(row["project_id"]), row["is_default"], row["spec"]) == (catalog.project_id, False, spec())


def test_saves_a_workflow_that_cannot_run_yet(catalog: Catalog) -> None:
    unfinished = spec()
    unfinished["edges"] = []
    catalog.change(f"/agents/{catalog.planner_id}/enabled", {"enabled": False}, "PUT")

    catalog.create("workflows", {"spec": unfinished})


def test_refuses_a_workflow_with_an_unknown_agent(catalog: Catalog) -> None:
    id = catalog.create("workflows", {"spec": spec()})
    other = catalog.add_project(catalog.org_id, "OTHER")
    catalog.add(
        "INSERT INTO agents (slug, source, project_id, name, stage) VALUES ('theirs', 'platform', %s, 'T', 'plan')",
        other,
    )
    before = catalog.everything()

    for slug in ("nobody", "theirs"):
        answer = catalog.refused(409, "invalid_workflow", "POST", "/workflows", {"spec": spec(slug)})
        assert [(item["code"], item["nodeId"]) for item in answer["details"]] == [("unknown_agent", "plan")]
        catalog.refused(409, "invalid_workflow", "PATCH", f"/workflows/{id}", {"version": 1, "spec": spec(slug)})

    assert catalog.everything() == before


def test_refuses_a_spec_of_the_wrong_shape(catalog: Catalog) -> None:
    answer = catalog.refused(409, "invalid_workflow", "POST", "/workflows", {"spec": {**spec(), "specVersion": 2}})

    assert [item["code"] for item in answer["details"]] == ["bad_spec"]


def test_raises_the_version_of_a_workflow_on_each_change(catalog: Catalog) -> None:
    id = catalog.create("workflows", {"spec": spec()})

    catalog.change(f"/workflows/{id}", {"version": 1, "spec": spec(name="Release")})

    row = catalog.one("workflows", id)
    assert (row["name"], row["description"], row["version"]) == ("Release", "Release, described", 2)
    before = catalog.everything()
    catalog.refused(409, "version_conflict", "PATCH", f"/workflows/{id}", {"version": 1, "isDefault": True})
    assert catalog.everything() == before


def test_keeps_one_default_workflow_per_project(catalog: Catalog) -> None:
    first = catalog.create("workflows", {"spec": spec(name="First")})
    second = catalog.create("workflows", {"spec": spec(name="Second")})

    catalog.change(f"/workflows/{first}", {"version": 1, "isDefault": True})
    catalog.change(f"/workflows/{second}", {"version": 1, "isDefault": True})

    assert [
        (row["name"], row["is_default"], row["version"])
        for row in catalog.rows("SELECT * FROM workflows ORDER BY name")
    ] == [("First", False, 2), ("Second", True, 2)]


def test_refuses_to_edit_what_was_not_created_in_the_platform(catalog: Catalog) -> None:
    skill = catalog.add("INSERT INTO skills (slug, source, name) VALUES ('s', 'builtin', 'S')")
    imported = catalog.add(
        "INSERT INTO agents (slug, source, project_id, branch, name, stage)"
        " VALUES ('r', 'repository', %s, 'main', 'R', 'plan')",
        catalog.project_id,
    )
    template = catalog.add("INSERT INTO workflows (name, spec) VALUES ('T', '{}')")
    before = catalog.everything()

    edits: list[tuple[str, dict[str, Any]]] = [
        (f"/agents/{catalog.planner_id}", {"name": "Mine"}),
        (f"/agents/{imported}", {"name": "Mine"}),
        (f"/skills/{skill}", {"name": "Mine"}),
        (f"/workflows/{template}", {"version": 1, "isDefault": True}),
    ]
    for path, body in edits:
        catalog.refused(403, "forbidden", "PATCH", path, body)

    assert catalog.everything() == before


def test_does_not_find_what_belongs_to_another_project(catalog: Catalog) -> None:
    other = catalog.add_project(catalog.org_id, "OTHER")
    admin = catalog.add_user(None, org_role="org_admin")
    theirs = {"user": admin, "project": other}
    agent_id = catalog.create("agents", AGENT, **theirs)
    skill_id = catalog.create("skills", SKILL, **theirs)
    workflow_id = catalog.create("workflows", {"spec": spec()}, **theirs)
    before = catalog.everything()

    catalog.refused(404, "not_found", "PATCH", f"/agents/{agent_id}", {"name": "Mine"})
    catalog.refused(404, "not_found", "PUT", f"/agents/{agent_id}/enabled", {"enabled": True})
    catalog.refused(404, "not_found", "PATCH", f"/skills/{skill_id}", {"name": "Mine"})
    catalog.refused(404, "not_found", "PATCH", f"/workflows/{workflow_id}", {"version": 1, "isDefault": True})

    assert catalog.everything() == before


Call = tuple[str, str, dict[str, Any]]


def every_change(catalog: Catalog) -> list[Call]:
    """One call of each route, on entries the owner made."""
    agent_id = catalog.create("agents", AGENT)
    skill_id = catalog.create("skills", SKILL)
    workflow_id = catalog.create("workflows", {"spec": spec()})
    return [
        ("POST", "/agents", {**AGENT, "slug": "second"}),
        ("PATCH", f"/agents/{agent_id}", {"name": "New"}),
        ("PUT", f"/agents/{agent_id}/enabled", {"enabled": False}),
        ("POST", "/skills", {**SKILL, "slug": "second"}),
        ("PATCH", f"/skills/{skill_id}", {"name": "New"}),
        ("POST", "/workflows", {"spec": spec()}),
        ("PATCH", f"/workflows/{workflow_id}", {"version": 1, "isDefault": True}),
    ]


@pytest.mark.parametrize("role, org_role", [("lead", "member"), (None, "org_admin")])
def test_lets_leads_and_org_admins_change_the_catalog(catalog: Catalog, role: str | None, org_role: str) -> None:
    calls = every_change(catalog)
    user = catalog.add_user(role, org_role=org_role)

    for method, path, body in calls:
        answer = catalog.send(method, path, body, user=user)
        assert answer.status_code in (201, 204), answer.text


@pytest.mark.parametrize("role", ["developer", "viewer"])
def test_forbids_other_members(catalog: Catalog, role: str) -> None:
    calls = every_change(catalog)
    user = catalog.add_user(role)
    before = catalog.everything()

    for method, path, body in calls:
        catalog.refused(403, "forbidden", method, path, body, user=user)

    assert catalog.everything() == before


@pytest.mark.parametrize("who", ["not_a_member", "other_organization", "unknown_user", "archived"])
def test_hides_the_project(catalog: Catalog, who: str) -> None:
    calls = every_change(catalog)
    if who == "not_a_member":
        user = catalog.add_user(None)
    elif who == "other_organization":
        user = catalog.add_user(None, org_role="org_admin", org_id=catalog.add_org("other"))
    elif who == "unknown_user":
        user = str(uuid4())
    else:
        user = catalog.owner
        catalog.db.execute("UPDATE projects SET archived_at = now()")
    before = catalog.everything()

    for method, path, body in calls:
        catalog.refused(404, "not_found", method, path, body, user=user)

    assert catalog.everything() == before


def test_reads_the_role_from_the_database_each_time(catalog: Catalog) -> None:
    catalog.create("skills", SKILL)
    catalog.db.execute("UPDATE project_members SET role = 'viewer' WHERE user_id = %s", (catalog.owner,))

    catalog.refused(403, "forbidden", "POST", "/skills", {**SKILL, "slug": "second"})


@pytest.mark.parametrize(
    "method, path, body",
    [
        ("POST", "/agents", {**AGENT, "name": "   "}),
        ("POST", "/agents", {**AGENT, "source": "builtin"}),
        ("POST", "/skills", {**SKILL, "slug": "Not A Slug"}),
        ("PATCH", f"/skills/{uuid4()}", {}),
        ("PATCH", f"/skills/{uuid4()}", {"name": None}),
        ("PATCH", f"/skills/{uuid4()}", {"slug": "renamed"}),
        ("PUT", f"/agents/{uuid4()}/enabled", {"enabled": "yes"}),
        ("PATCH", f"/workflows/{uuid4()}", {"version": 1}),
        ("PATCH", f"/workflows/{uuid4()}", {"version": 1, "isDefault": False}),
        ("PATCH", f"/workflows/{uuid4()}", {"isDefault": True}),
        ("PATCH", "/skills/not-an-id", {"name": "New"}),
    ],
)
def test_refuses_a_body_that_breaks_the_contract(
    catalog: Catalog, method: str, path: str, body: dict[str, Any]
) -> None:
    before = catalog.everything()

    catalog.refused(400, "invalid_request", method, path, body)

    assert catalog.everything() == before


def test_answers_only_the_gateway(catalog: Catalog) -> None:
    answer = catalog.client.post("/catalog/skills", json={"projectId": catalog.project_id, **SKILL})

    assert answer.status_code == 401
