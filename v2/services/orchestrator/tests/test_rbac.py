import pytest

from app.rbac import PERMISSIONS, PROJECT_ROLES, Actor, can


def test_the_matrix_has_a_grant_for_every_role() -> None:
    assert PROJECT_ROLES == ("owner", "lead", "developer", "viewer")
    for grants in PERMISSIONS.values():
        assert set(grants) == {"org_admin", *PROJECT_ROLES}
        assert set(grants.values()) <= {"yes", "own", "no"}


@pytest.mark.parametrize("permission", ["agent.configure", "workflow.edit"])
def test_only_admins_owners_and_leads_change_the_catalog(permission: str) -> None:
    assert can(Actor("u", "org_admin"), permission)
    assert [role for role in PROJECT_ROLES if can(Actor("u", "member", role), permission)] == ["owner", "lead"]


def test_someone_who_is_not_a_member_may_do_nothing() -> None:
    assert not any(can(Actor("u", "member"), permission) for permission in PERMISSIONS)


def test_an_own_grant_needs_the_person_to_own_it() -> None:
    developer = Actor("u", "member", "developer")

    assert can(developer, "story.edit", owner_id="u")
    assert not can(developer, "story.edit", owner_id="someone-else")
    assert not can(developer, "story.edit")


def test_an_unknown_permission_is_an_error() -> None:
    with pytest.raises(KeyError):
        can(Actor("u", "org_admin"), "catalog.delete")
