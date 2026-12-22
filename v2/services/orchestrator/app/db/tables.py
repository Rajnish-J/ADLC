"""SQLAlchemy Core mirrors of the tables this service uses.

The API owns the schema (apps/api/src/db/schema.ts) and every migration; nothing here creates or changes a table.
SCHEMA.md lists which tables are mirrored, and tests/test_schema_parity.py checks these against the latest Drizzle
snapshot. Change both sides in the same pull request. Foreign keys are declared only between mirrored tables.
"""

from datetime import datetime

from sqlalchemy import Column, DateTime, ForeignKey, Integer, MetaData, PrimaryKeyConstraint, Table, Text, text
from sqlalchemy.dialects import postgresql

metadata = MetaData()

# Values come from @adlc/contracts (ORG_ROLES, PROJECT_ROLES).
org_role = postgresql.ENUM("org_admin", "member", name="org_role", create_type=False)
project_role = postgresql.ENUM("owner", "lead", "developer", "viewer", name="project_role", create_type=False)


def _id() -> Column[str]:
    return Column("id", postgresql.UUID(as_uuid=False), primary_key=True, server_default=text("gen_random_uuid()"))


def _created_at() -> Column[datetime]:
    return Column("created_at", DateTime(timezone=True), nullable=False, server_default=text("now()"))


users = Table(
    "users",
    metadata,
    _id(),
    Column("org_id", postgresql.UUID(as_uuid=False), nullable=False),
    Column("email", Text, nullable=False),
    Column("display_name", Text, nullable=False),
    Column("avatar_url", Text),
    Column("org_role", org_role, nullable=False, server_default="member"),
    _created_at(),
)

projects = Table(
    "projects",
    metadata,
    _id(),
    Column("org_id", postgresql.UUID(as_uuid=False), nullable=False),
    Column("key", Text, nullable=False),
    Column("name", Text, nullable=False),
    Column("description", Text, nullable=False, server_default=""),
    Column("settings", postgresql.JSONB, nullable=False, server_default=text("'{}'::jsonb")),
    Column("next_story_number", Integer, nullable=False, server_default=text("1")),
    Column("archived_at", DateTime(timezone=True)),
    _created_at(),
)

project_members = Table(
    "project_members",
    metadata,
    Column("project_id", postgresql.UUID(as_uuid=False), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
    Column("user_id", postgresql.UUID(as_uuid=False), ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
    Column("role", project_role, nullable=False),
    _created_at(),
    PrimaryKeyConstraint("project_id", "user_id"),
)
