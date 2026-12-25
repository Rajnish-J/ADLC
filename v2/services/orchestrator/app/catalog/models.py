"""The bodies of the catalog routes, as the gateway sends them: the inputs of packages/contracts/src/catalog.ts and the
id of the project. The limits are the same, so change them together.
"""

from typing import Annotated, Any, ClassVar, Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from pydantic.alias_generators import to_camel

from app.workflows.spec import Slug

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Description = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2_000)]
Instructions = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=50_000)]
Stage = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=50)]
Tools = Annotated[list[Annotated[str, Field(min_length=1, max_length=100)]], Field(max_length=100)]
Model = Annotated[str, Field(min_length=1, max_length=120)]
MinProjectRole = Literal["owner", "lead", "developer", "viewer"]
ExecutionTarget = Literal["local", "server"]


class _Body(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, extra="forbid")

    project_id: UUID


class _Changes(_Body):
    """An edit: only the fields that were sent change, and at least one of them must be given."""

    nullable: ClassVar[frozenset[str]] = frozenset()
    always: ClassVar[frozenset[str]] = frozenset({"project_id"})
    """The fields that say what is edited, not what changes."""

    @model_validator(mode="after")
    def _changes_something(self) -> Self:
        given = self.model_fields_set - self.always
        if not given:
            raise ValueError("Give at least one thing to change.")
        empty = sorted(name for name in given - self.nullable if getattr(self, name) is None)
        if empty:
            raise ValueError(f"These cannot be null: {', '.join(map(to_camel, empty))}.")
        return self

    def changes(self) -> dict[str, Any]:
        """By column name."""
        return self.model_dump(exclude_unset=True, exclude=set(self.always))


class CreateSkill(_Body):
    slug: Slug
    name: Name
    description: Description = ""
    instructions: Instructions
    min_project_role: MinProjectRole | None = None


class CreateAgent(CreateSkill):
    stage: Stage
    execution_target: ExecutionTarget = "local"
    tools: Tools = []
    model: Model | None = None


class UpdateSkill(_Changes):
    nullable = frozenset({"min_project_role"})

    name: Name | None = None
    description: Description | None = None
    instructions: Instructions | None = None
    min_project_role: MinProjectRole | None = None


class UpdateAgent(UpdateSkill):
    nullable = frozenset({"min_project_role", "model"})

    stage: Stage | None = None
    execution_target: ExecutionTarget | None = None
    tools: Tools | None = None
    model: Model | None = None


class SetEnabled(_Body):
    enabled: Annotated[bool, Field(strict=True)]


class CreateWorkflow(_Body):
    spec: dict[str, Any]
    """Checked by the service, with the models of app/workflows/spec.py."""


class UpdateWorkflow(_Changes):
    always = frozenset({"project_id", "version"})

    version: Annotated[int, Field(strict=True, gt=0, le=2**31 - 1)]
    """The version the edit is based on."""
    spec: dict[str, Any] | None = None
    is_default: Annotated[bool, Field(strict=True)] | None = None

    @model_validator(mode="after")
    def _only_makes_a_default(self) -> Self:
        if self.is_default is False:
            raise ValueError("Choose another workflow to take the default away.")
        return self


class _Imported(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, extra="forbid")


class ImportSkill(_Imported):
    """A skill found in a repository. Unlike one made in the platform, it may lack instructions; `issues` says so."""

    slug: Slug
    name: Name
    description: Description = ""
    instructions: Annotated[str, Field(max_length=1_048_576)] = ""
    source_path: Annotated[str, Field(min_length=1, max_length=1_000)]
    content_hash: Annotated[str, Field(min_length=1, max_length=128)]
    issues: Annotated[list[Annotated[str, Field(max_length=500)]], Field(max_length=20)] = []


class ImportAgent(ImportSkill):
    stage: Stage
    tools: Tools = []
    model: Model | None = None


class ImportCatalog(_Imported):
    """The body of POST /catalog/import: everything the default branch defines. `branch` is null without one."""

    project_id: UUID
    branch: Annotated[str, Field(min_length=1, max_length=255)] | None
    agents: Annotated[list[ImportAgent], Field(max_length=500)] = []
    skills: Annotated[list[ImportSkill], Field(max_length=500)] = []

    @model_validator(mode="after")
    def _entries_need_a_branch(self) -> Self:
        if self.branch is None and (self.agents or self.skills):
            raise ValueError("Say which branch the entries are on.")
        return self
