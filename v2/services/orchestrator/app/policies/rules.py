"""The rules that hold for a run: the one that holds everywhere, those of its project and those of the person who
started it (ADR 0013). A person can only add to the others, because every rule is checked on its own and the strictest
effect wins.
"""

from dataclasses import dataclass
from typing import Any, Literal

from sqlalchemy import RowMapping, func, or_, select
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.tables import guidelines, policies, policy_exceptions

Layer = Literal["platform", "project", "person"]
Rule = dict[str, Any]
"""As AnyRuleSchema in packages/contracts/src/policies.ts."""

SECRETS_RULE: Rule = {"id": "5ec2e750-0000-4000-8000-000000000001", "kind": "secrets", "effect": "block"}
"""In the code and in no table, so that no request can change it or switch it off."""
DEFAULT_PROJECT_RULES: tuple[Rule, ...] = (
    {"id": "5ec2e750-0000-4000-8000-000000000002", "kind": "dependencies", "effect": "note"},
    {"id": "5ec2e750-0000-4000-8000-000000000003", "kind": "risky_changes", "effect": "note"},
)


@dataclass(frozen=True)
class LayeredRule:
    layer: Layer
    version: int
    """Of the rules of the layer. 0 for those that nobody set."""
    rule: Rule


@dataclass(frozen=True)
class Excepted:
    """One place where a rule does not hold, as PolicyExceptionSchema."""

    id: str
    rule_id: str
    kind: str
    path: str
    fingerprint: str | None


async def exceptions_of(connection: AsyncConnection, project_id: str) -> list[Excepted]:
    """Those that hold now, by the clock of the database. One that is over needs nobody to end it."""
    columns = policy_exceptions.c
    query = select(columns.id, columns.rule_id, columns.kind, columns.path, columns.fingerprint).where(
        columns.project_id == project_id, columns.ended_at.is_(None), columns.expires_at > func.now()
    )
    return [
        Excepted(str(row.id), row.rule_id, row.kind, row.path, row.fingerprint)
        for row in await connection.execute(query)
    ]


def layered(project: tuple[int, list[Rule]] | None, person: tuple[int, list[Rule]] | None) -> list[LayeredRule]:
    """All rules in the order of their layers. An id counts once, so that no layer can take the place of the one before
    it."""
    version, rules = project or (0, list(DEFAULT_PROJECT_RULES))
    own_version, own = person or (0, [])
    found: dict[str, LayeredRule] = {}
    for item in (
        LayeredRule("platform", 0, SECRETS_RULE),
        *(LayeredRule("project", version, rule) for rule in rules),
        *(LayeredRule("person", own_version, rule) for rule in own),
    ):
        found.setdefault(item.rule["id"], item)
    return list(found.values())


async def rules_of(connection: AsyncConnection, run: RowMapping) -> list[LayeredRule]:
    """The rules as they are now."""
    query = select(policies).where(
        policies.c.project_id == run["project_id"],
        or_(policies.c.user_id.is_(None), policies.c.user_id == run["user_id"]),
    )
    rows = (await connection.execute(query)).mappings().all()
    project = next(((row["version"], row["rules"]) for row in rows if row["user_id"] is None), None)
    person = next(((row["version"], row["rules"]) for row in rows if row["user_id"] is not None), None)
    return layered(project, person)


async def guidelines_of(connection: AsyncConnection, run: RowMapping) -> dict[str, str | None] | None:
    """The text of the project and of the person who started the run. None when neither has any."""
    query = select(guidelines.c.user_id, guidelines.c.text).where(
        guidelines.c.project_id == run["project_id"],
        or_(guidelines.c.user_id.is_(None), guidelines.c.user_id == run["user_id"]),
    )
    found: dict[str, str | None] = {"project": None, "person": None}
    for user_id, text in await connection.execute(query):
        found["project" if user_id is None else "person"] = text.strip() or None
    return found if any(found.values()) else None


def for_window(rules: list[LayeredRule], exceptions: list[Excepted]) -> list[dict[str, Any]]:
    """As LayeredRuleSchema. The one about secrets is left out: nobody has to be told that it holds."""
    found = []
    for item in rules:
        if item.layer != "platform":
            # One for a single finding does not free the whole file.
            paths = sorted({one.path for one in exceptions if one.rule_id == item.rule["id"] and not one.fingerprint})
            found.append({"layer": item.layer, "rule": item.rule, **({"exceptions": paths} if paths else {})})
    return found
