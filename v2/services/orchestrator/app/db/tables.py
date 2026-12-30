"""SQLAlchemy Core mirrors of the tables this service uses.

The API owns the schema (apps/api/src/db/schema.ts) and every migration; nothing here creates or changes a table.
SCHEMA.md lists which tables are mirrored, and tests/test_schema_parity.py checks these against the latest Drizzle
snapshot. Change both sides in the same pull request. Foreign keys are declared only between mirrored tables.
"""

from datetime import datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    Date,
    DateTime,
    Double,
    ForeignKey,
    ForeignKeyConstraint,
    Identity,
    Integer,
    MetaData,
    PrimaryKeyConstraint,
    Table,
    Text,
    text,
)
from sqlalchemy.dialects import postgresql

metadata = MetaData()

# Values come from @adlc/contracts (ORG_ROLES, PROJECT_ROLES).
org_role = postgresql.ENUM("org_admin", "member", name="org_role", create_type=False)
project_role = postgresql.ENUM("owner", "lead", "developer", "viewer", name="project_role", create_type=False)
catalog_source = postgresql.ENUM("builtin", "platform", "repository", name="catalog_source", create_type=False)
execution_target = postgresql.ENUM("local", "server", name="execution_target", create_type=False)
story_status = postgresql.ENUM(
    "draft", "ready", "in_progress", "in_review", "done", name="story_status", create_type=False
)
story_priority = postgresql.ENUM("critical", "high", "medium", "low", name="story_priority", create_type=False)
task_status = postgresql.ENUM("todo", "in_progress", "done", name="task_status", create_type=False)
story_activity_kind = postgresql.ENUM(
    "created",
    "updated",
    "status_changed",
    "assigned",
    "unassigned",
    "blocked",
    "unblocked",
    "task_added",
    "task_updated",
    "task_removed",
    "link_added",
    "link_removed",
    "run_started",
    "run_finished",
    name="story_activity_kind",
    create_type=False,
)
debug_session_status = postgresql.ENUM(
    "collecting", "diagnosing", "diagnosed", "resolved", "dismissed", name="debug_session_status", create_type=False
)
debug_trigger = postgresql.ENUM("tests_failed", "person", "agent", name="debug_trigger", create_type=False)
run_driver = postgresql.ENUM("extension", "orchestrator", name="run_driver", create_type=False)
run_origin = postgresql.ENUM("extension", "server", "web", name="run_origin", create_type=False)
run_purpose = postgresql.ENUM("work", "benchmark", name="run_purpose", create_type=False)
run_status = postgresql.ENUM(
    "requested",
    "queued",
    "running",
    "awaiting_approval",
    "completed",
    "failed",
    "cancelled",
    "expired",
    name="run_status",
    create_type=False,
)
run_step_status = postgresql.ENUM(
    "running", "succeeded", "failed", "skipped", "blocked", name="run_step_status", create_type=False
)

step_phase = postgresql.ENUM("plan", "execute", name="step_phase", create_type=False)
step_assignment_status = postgresql.ENUM(
    "pending", "delivered", "submitted", "cancelled", name="step_assignment_status", create_type=False
)

# In a column that may be empty, None is the SQL null and not the JSON one.
_JSON = postgresql.JSONB(none_as_null=True)
_EMPTY_LIST = text("'[]'::jsonb")
_EMPTY_ARRAY = text("'{}'::text[]")


def _id() -> Column[str]:
    return Column("id", postgresql.UUID(as_uuid=False), primary_key=True, server_default=text("gen_random_uuid()"))


def _created_at() -> Column[datetime]:
    return Column("created_at", DateTime(timezone=True), nullable=False, server_default=text("now()"))


def _updated_at() -> Column[datetime]:
    return Column("updated_at", DateTime(timezone=True), nullable=False, server_default=text("now()"))


def _reference(name: str, target: str, *, ondelete: str, nullable: bool = False) -> Column[str]:
    return Column(name, postgresql.UUID(as_uuid=False), ForeignKey(target, ondelete=ondelete), nullable=nullable)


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

agents = Table(
    "agents",
    metadata,
    _id(),
    Column("slug", Text, nullable=False),
    Column("source", catalog_source, nullable=False),
    _reference("project_id", "projects.id", ondelete="CASCADE", nullable=True),
    Column("branch", Text),
    Column("source_path", Text),
    Column("content_hash", Text),
    Column("name", Text, nullable=False),
    Column("description", Text, nullable=False, server_default=""),
    Column("instructions", Text, nullable=False, server_default=""),
    Column("min_project_role", project_role),
    Column("issues", _JSON, nullable=False, server_default=_EMPTY_LIST),
    _created_at(),
    Column("stage", Text, nullable=False),
    Column("execution_target", execution_target, nullable=False, server_default="local"),
    Column("tools", postgresql.ARRAY(Text), nullable=False, server_default=_EMPTY_ARRAY),
    Column("model", Text),
)

skills = Table(
    "skills",
    metadata,
    _id(),
    Column("slug", Text, nullable=False),
    Column("source", catalog_source, nullable=False),
    _reference("project_id", "projects.id", ondelete="CASCADE", nullable=True),
    Column("branch", Text),
    Column("source_path", Text),
    Column("content_hash", Text),
    Column("name", Text, nullable=False),
    Column("description", Text, nullable=False, server_default=""),
    Column("instructions", Text, nullable=False, server_default=""),
    Column("min_project_role", project_role),
    Column("issues", _JSON, nullable=False, server_default=_EMPTY_LIST),
    _created_at(),
)

project_agents = Table(
    "project_agents",
    metadata,
    _reference("project_id", "projects.id", ondelete="CASCADE"),
    _reference("agent_id", "agents.id", ondelete="CASCADE"),
    Column("enabled", Boolean, nullable=False, server_default=text("true")),
    _updated_at(),
    PrimaryKeyConstraint("project_id", "agent_id"),
)

workflows = Table(
    "workflows",
    metadata,
    _id(),
    _reference("project_id", "projects.id", ondelete="CASCADE", nullable=True),
    Column("name", Text, nullable=False),
    Column("description", Text, nullable=False, server_default=""),
    Column("is_default", Boolean, nullable=False, server_default=text("false")),
    Column("spec", _JSON, nullable=False),
    Column("version", Integer, nullable=False, server_default=text("1")),
    _created_at(),
)

stories = Table(
    "stories",
    metadata,
    _id(),
    _reference("project_id", "projects.id", ondelete="CASCADE"),
    Column("number", Integer, nullable=False),
    Column("title", Text, nullable=False),
    Column("description", Text, nullable=False, server_default=""),
    Column("status", story_status, nullable=False, server_default="draft"),
    Column("priority", story_priority, nullable=False, server_default="medium"),
    _reference("assignee_id", "users.id", ondelete="SET NULL", nullable=True),
    Column("labels", postgresql.ARRAY(Text), nullable=False, server_default=_EMPTY_ARRAY),
    Column("acceptance_criteria", _JSON, nullable=False, server_default=_EMPTY_LIST),
    Column("is_blocked", Boolean, nullable=False, server_default=text("false")),
    Column("blocked_reason", Text),
    Column("due_date", Date),
    Column("rank", Double, nullable=False, server_default=text("0")),
    Column("version", Integer, nullable=False, server_default=text("1")),
    Column("next_task_number", Integer, nullable=False, server_default=text("1")),
    _reference("created_by", "users.id", ondelete="SET NULL", nullable=True),
    _created_at(),
    _updated_at(),
)

story_tasks = Table(
    "story_tasks",
    metadata,
    _id(),
    _reference("story_id", "stories.id", ondelete="CASCADE"),
    Column("number", Integer, nullable=False),
    Column("title", Text, nullable=False),
    Column("description", Text, nullable=False, server_default=""),
    Column("status", task_status, nullable=False, server_default="todo"),
    _reference("assignee_id", "users.id", ondelete="SET NULL", nullable=True),
    Column("issue", _JSON),
    Column("rank", Double, nullable=False, server_default=text("0")),
    Column("version", Integer, nullable=False, server_default=text("1")),
    _reference("created_by", "users.id", ondelete="SET NULL", nullable=True),
    _created_at(),
    _updated_at(),
)

story_activity = Table(
    "story_activity",
    metadata,
    Column("id", BigInteger, Identity(always=True), primary_key=True),
    _reference("story_id", "stories.id", ondelete="CASCADE"),
    Column("kind", story_activity_kind, nullable=False),
    _reference("actor_id", "users.id", ondelete="SET NULL", nullable=True),
    Column("data", _JSON, nullable=False, server_default=text("'{}'::jsonb")),
    _created_at(),
)

runs = Table(
    "runs",
    metadata,
    _id(),
    _reference("project_id", "projects.id", ondelete="CASCADE"),
    _reference("story_id", "stories.id", ondelete="SET NULL", nullable=True),
    _reference("task_id", "story_tasks.id", ondelete="SET NULL", nullable=True),
    _reference("workflow_id", "workflows.id", ondelete="SET NULL", nullable=True),
    Column("workflow_version", Integer),
    Column("workflow_name", Text, nullable=False),
    Column("spec_snapshot", _JSON, nullable=False),
    Column("driver", run_driver, nullable=False),
    Column("origin", run_origin, nullable=False),
    Column("purpose", run_purpose, nullable=False, server_default="work"),
    Column("status", run_status, nullable=False),
    _reference("user_id", "users.id", ondelete="SET NULL", nullable=True),
    Column("harness", Text),
    Column("model", Text),
    Column("client_id", Text),
    Column("prompt", Text),
    Column("pending_approval", _JSON),
    Column("error", Text),
    Column("tokens_in", Integer, nullable=False, server_default=text("0")),
    Column("tokens_out", Integer, nullable=False, server_default=text("0")),
    _created_at(),
    Column("claimed_at", DateTime(timezone=True)),
    Column("started_at", DateTime(timezone=True)),
    Column("finished_at", DateTime(timezone=True)),
    _updated_at(),
    _reference("parent_run_id", "runs.id", ondelete="SET NULL", nullable=True),
    Column("from_step_id", Text),
    Column("retry_instruction", Text),
    Column("environment_check", Boolean, nullable=False, server_default=text("false")),
)

run_steps = Table(
    "run_steps",
    metadata,
    _reference("run_id", "runs.id", ondelete="CASCADE"),
    Column("step_id", Text, nullable=False),
    Column("seq", Integer, nullable=False),
    Column("node_id", Text, nullable=False),
    Column("kind", Text, nullable=False),
    Column("label", Text, nullable=False),
    Column("status", run_step_status, nullable=False),
    Column("agent_slug", Text),
    Column("agent_version", Text),
    Column("skills", postgresql.ARRAY(Text), nullable=False, server_default=_EMPTY_ARRAY),
    Column("skills_used", _JSON, nullable=False, server_default=_EMPTY_LIST),
    Column("harness", Text),
    Column("model", Text),
    Column("plan", Text),
    Column("output", Text),
    Column("error", Text),
    Column("approval", _JSON),
    Column("gate_pass", Boolean),
    Column("gate_reason", Text),
    Column("changed_files", postgresql.ARRAY(Text), nullable=False, server_default=_EMPTY_ARRAY),
    Column("tool_calls", Integer),
    Column("tokens_in", Integer),
    Column("tokens_out", Integer),
    Column("started_at", DateTime(timezone=True)),
    Column("finished_at", DateTime(timezone=True)),
    Column("taken_from_run_id", postgresql.UUID(as_uuid=False)),
    PrimaryKeyConstraint("run_id", "step_id"),
)

run_evaluations = Table(
    "run_evaluations",
    metadata,
    _reference("run_id", "runs.id", ondelete="CASCADE"),
    Column("step_id", Text, nullable=False),
    Column("evaluator", Text, nullable=False),
    Column("score", Double),
    Column("threshold", Double),
    Column("pass", Boolean, nullable=False),
    Column("required", Boolean, nullable=False),
    Column("reason", Text),
    Column("tokens_in", Integer),
    Column("tokens_out", Integer),
    Column("details", _JSON),
    _created_at(),
    PrimaryKeyConstraint("run_id", "step_id", "evaluator"),
)

run_events = Table(
    "run_events",
    metadata,
    _reference("run_id", "runs.id", ondelete="CASCADE"),
    Column("seq", Integer, nullable=False),
    Column("at", DateTime(timezone=True), nullable=False),
    Column("type", Text, nullable=False),
    Column("step_id", Text),
    Column("agent_name", Text),
    Column("skill", Text),
    Column("tool", Text),
    Column("path", Text),
    Column("summary", Text),
    Column("data", _JSON, nullable=False, server_default=text("'{}'::jsonb")),
    Column("evidence_id", postgresql.UUID(as_uuid=False)),
    PrimaryKeyConstraint("run_id", "seq"),
)

run_artifacts = Table(
    "run_artifacts",
    metadata,
    _id(),
    Column("run_id", postgresql.UUID(as_uuid=False), nullable=False),
    Column("seq", Integer, nullable=False),
    Column("kind", Text, nullable=False),
    Column("content", Text, nullable=False),
    Column("size", Integer, nullable=False),
    Column("hash", Text, nullable=False),
    Column("truncated", Boolean, nullable=False),
    _created_at(),
    Column("expires_at", DateTime(timezone=True), nullable=False),
    ForeignKeyConstraint(["run_id", "seq"], ["run_events.run_id", "run_events.seq"], ondelete="CASCADE"),
)

run_changes = Table(
    "run_changes",
    metadata,
    Column("run_id", postgresql.UUID(as_uuid=False), ForeignKey("runs.id", ondelete="CASCADE"), primary_key=True),
    Column("branch", Text),
    Column("base_sha", Text),
    Column("head_sha", Text),
    Column("files", _JSON, nullable=False, server_default=text("'[]'::jsonb")),
    Column("files_truncated", Boolean, nullable=False, server_default=text("false")),
    Column("additions", Integer, nullable=False, server_default=text("0")),
    Column("deletions", Integer, nullable=False, server_default=text("0")),
    Column("commits", _JSON, nullable=False, server_default=text("'[]'::jsonb")),
    Column("patch", Text),
    Column("patch_truncated", Boolean, nullable=False, server_default=text("false")),
    Column("patch_expires_at", DateTime(timezone=True)),
    _updated_at(),
)

test_runs = Table(
    "test_runs",
    metadata,
    Column("id", postgresql.UUID(as_uuid=False), primary_key=True),
    _reference("run_id", "runs.id", ondelete="CASCADE"),
    Column("step_id", Text),
    Column("runner", Text, nullable=False),
    Column("name", Text, nullable=False),
    Column("command", Text),
    Column("commit_sha", Text),
    Column("tree_hash", Text),
    Column("passed", Integer, nullable=False, server_default=text("0")),
    Column("failed", Integer, nullable=False, server_default=text("0")),
    Column("skipped", Integer, nullable=False, server_default=text("0")),
    Column("broken", Integer, nullable=False, server_default=text("0")),
    Column("exit_code", Integer),
    Column("problem", Text),
    Column("is_healthy", Boolean),
    Column("is_partial", Boolean, nullable=False, server_default=text("false")),
    Column("started_at", DateTime(timezone=True), nullable=False),
    Column("finished_at", DateTime(timezone=True), nullable=False),
    _created_at(),
    Column("expires_at", DateTime(timezone=True)),
)

test_results = Table(
    "test_results",
    metadata,
    _reference("test_run_id", "test_runs.id", ondelete="CASCADE"),
    Column("seq", Integer, nullable=False),
    Column("name", Text),
    Column("file", Text),
    Column("line", Integer),
    Column("status", Text, nullable=False),
    Column("duration_ms", Integer),
    Column("retries", Integer, nullable=False, server_default=text("0")),
    Column("error", Text),
    Column("stack", Text),
    Column("signature", Text),
    PrimaryKeyConstraint("test_run_id", "seq"),
)

debug_sessions = Table(
    "debug_sessions",
    metadata,
    _id(),
    _reference("run_id", "runs.id", ondelete="CASCADE"),
    Column("step_id", Text),
    Column("test_run_id", postgresql.UUID(as_uuid=False), ForeignKey("test_runs.id", ondelete="SET NULL")),
    Column("trigger", debug_trigger, nullable=False),
    Column("status", debug_session_status, nullable=False, server_default=text("'collecting'")),
    Column("started_by", postgresql.UUID(as_uuid=False), ForeignKey("users.id", ondelete="SET NULL")),
    Column("closed_by", postgresql.UUID(as_uuid=False), ForeignKey("users.id", ondelete="SET NULL")),
    Column("closed_at", DateTime(timezone=True)),
    Column("resolution", Text),
    _created_at(),
    _updated_at(),
)

diagnoses = Table(
    "diagnoses",
    metadata,
    _id(),
    _reference("session_id", "debug_sessions.id", ondelete="CASCADE"),
    Column("version", Integer, nullable=False),
    Column("timeline", postgresql.JSONB, nullable=False),
    Column("causes", postgresql.JSONB, nullable=False),
    Column("model", Text),
    Column("no_ai_reason", Text),
    Column("tokens_in", Integer),
    Column("tokens_out", Integer),
    Column("verdict", Text),
    Column("right_cause", Integer),
    Column("rated_by", postgresql.UUID(as_uuid=False), ForeignKey("users.id", ondelete="SET NULL")),
    Column("rated_at", DateTime(timezone=True)),
    _created_at(),
    Column("expires_at", DateTime(timezone=True)),
)

step_assignments = Table(
    "step_assignments",
    metadata,
    _id(),
    _reference("run_id", "runs.id", ondelete="CASCADE"),
    Column("step_id", Text, nullable=False),
    Column("node_id", Text, nullable=False),
    Column("phase", step_phase, nullable=False),
    Column("harness", Text, nullable=False),
    Column("status", step_assignment_status, nullable=False, server_default="pending"),
    Column("payload", _JSON, nullable=False),
    Column("result", _JSON),
    Column("interrupt_id", Text),
    _created_at(),
    Column("delivered_at", DateTime(timezone=True)),
    Column("submitted_at", DateTime(timezone=True)),
)

harness_windows = Table(
    "harness_windows",
    metadata,
    _reference("user_id", "users.id", ondelete="CASCADE"),
    Column("client_id", Text, nullable=False),
    Column("harnesses", postgresql.ARRAY(Text), nullable=False),
    Column("features", postgresql.ARRAY(Text), nullable=False, server_default=_EMPTY_ARRAY),
    Column("last_seen_at", DateTime(timezone=True), nullable=False, server_default=text("now()")),
    PrimaryKeyConstraint("user_id", "client_id"),
)

policies = Table(
    "policies",
    metadata,
    _id(),
    _reference("project_id", "projects.id", ondelete="CASCADE"),
    _reference("user_id", "users.id", ondelete="CASCADE", nullable=True),
    Column("rules", _JSON, nullable=False),
    Column("version", Integer, nullable=False, server_default=text("1")),
    _reference("updated_by", "users.id", ondelete="SET NULL", nullable=True),
    _created_at(),
    _updated_at(),
)

guidelines = Table(
    "guidelines",
    metadata,
    _id(),
    _reference("project_id", "projects.id", ondelete="CASCADE"),
    _reference("user_id", "users.id", ondelete="CASCADE", nullable=True),
    Column("text", Text, nullable=False),
    Column("version", Integer, nullable=False, server_default=text("1")),
    _reference("updated_by", "users.id", ondelete="SET NULL", nullable=True),
    _created_at(),
    _updated_at(),
)

policy_results = Table(
    "policy_results",
    metadata,
    _id(),
    _reference("run_id", "runs.id", ondelete="CASCADE"),
    Column("step_id", Text),
    Column("rule_id", postgresql.UUID(as_uuid=False), nullable=False),
    Column("layer", Text, nullable=False),
    Column("rule", _JSON, nullable=False),
    Column("version", Integer, nullable=False),
    Column("outcome", Text, nullable=False),
    Column("how", Text, nullable=False),
    Column("findings", _JSON, nullable=False, server_default=_EMPTY_LIST),
    Column("count", Integer, nullable=False, server_default=text("0")),
    Column("reason", Text),
    Column("decision", Text),
    _reference("decided_by", "users.id", ondelete="SET NULL", nullable=True),
    Column("decided_at", DateTime(timezone=True)),
    _created_at(),
)

policy_exceptions = Table(
    "policy_exceptions",
    metadata,
    _id(),
    _reference("project_id", "projects.id", ondelete="CASCADE"),
    Column("rule_id", postgresql.UUID(as_uuid=False), nullable=False),
    Column("kind", Text, nullable=False),
    Column("path", Text, nullable=False),
    Column("fingerprint", Text),
    Column("reason", Text, nullable=False),
    _reference("created_by", "users.id", ondelete="SET NULL", nullable=True),
    _created_at(),
    Column("expires_at", DateTime(timezone=True), nullable=False),
    Column("ended_at", DateTime(timezone=True)),
    _reference("ended_by", "users.id", ondelete="SET NULL", nullable=True),
)

environment_checks = Table(
    "environment_checks",
    metadata,
    _id(),
    _reference("project_id", "projects.id", ondelete="CASCADE"),
    # The computer is known to the API only.
    Column("computer_id", postgresql.UUID(as_uuid=False), nullable=False),
    _reference("run_id", "runs.id", ondelete="CASCADE", nullable=True),
    Column("folder_name", Text, nullable=False),
    Column("passed", Boolean, nullable=False),
    Column("items", _JSON, nullable=False),
    Column("checked_at", DateTime(timezone=True), nullable=False, server_default=text("now()")),
)
