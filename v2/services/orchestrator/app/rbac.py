"""Who may do what (ADR 0010). The matrix is in rbac.json, generated from packages/contracts by
`npm run rbac:generate`, and `can()` reads it the way `can()` in packages/contracts/src/rbac.ts does.
"""

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

_RBAC: dict[str, Any] = json.loads(Path(__file__).with_name("rbac.json").read_text(encoding="utf-8"))

PROJECT_ROLES: tuple[str, ...] = tuple(_RBAC["projectRoles"])
"""Highest first."""
PERMISSIONS: dict[str, dict[str, str]] = _RBAC["permissions"]


@dataclass(frozen=True)
class Actor:
    """A person, with their role in the project at hand."""

    user_id: str
    org_role: str
    project_role: str | None = None
    """None outside a project, and for someone who is not a member of it."""


def can(actor: Actor, permission: str, *, owner_id: str | None = None) -> bool:
    """Whether the actor may do it. `owner_id` is whose thing it is: an `own` grant without one is a no."""
    role = "org_admin" if actor.org_role == "org_admin" else actor.project_role
    if role is None:
        return False
    grant = PERMISSIONS[permission][role]
    return grant == "yes" or (grant == "own" and owner_id == actor.user_id)
