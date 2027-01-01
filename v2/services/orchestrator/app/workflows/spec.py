"""The workflow spec: the JSON a workflow is stored as, and the graph a run is compiled from.

The models follow packages/contracts/src/workflowSpec.ts: the same limits, the same defaults, and unknown settings are
refused. tests/workflow-cases.json is run against both, so change them together. Like the contract, they check the
shape of each part. Rules about the whole graph are in app/workflows/validate.py.
"""

from collections.abc import Mapping
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    SerializerFunctionWrapHandler,
    StringConstraints,
    field_validator,
    model_serializer,
)
from pydantic.alias_generators import to_camel

Slug = Annotated[str, StringConstraints(max_length=100, pattern=r"^[a-z0-9][a-z0-9-]*$")]
HarnessId = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9-]{0,39}$")]
SdlcStep = Literal["design", "implement", "review", "release"]
GateTests = Literal["required", "advisory", "only"]
StepContext = Literal["auto", "off"] | Annotated[int, Field(ge=1_000, le=32_000)]
Branch = Literal["IF", "ELSE_IF", "ELSE"]
Variable = Annotated[str, StringConstraints(min_length=1, max_length=200)]
NodeId = Annotated[str, StringConstraints(min_length=1, max_length=200)]
# The largest whole number that JavaScript holds exactly, which is also the limit of zod's int().
PositiveInt = Annotated[int, Field(gt=0, le=2**53 - 1)]
ToolName = Annotated[str, StringConstraints(min_length=1, max_length=200)]


class SpecModel(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", frozen=True, alias_generator=to_camel)


class Position(SpecModel):
    x: float
    y: float


class NodeFields(SpecModel):
    id: NodeId
    label: Annotated[str, StringConstraints(max_length=300)]
    position: Position | None = None

    @field_validator("position", mode="before")
    @classmethod
    def _leave_out_instead_of_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("Leave the position out instead of null.")
        return value


def _left_out(value: object) -> object:
    """A setting that nobody made is not in the spec, and null is not a way to write that."""
    if value is None:
        raise ValueError("Leave the setting out instead of null.")
    return value


def _without(written: dict[str, Any], optional: tuple[str, ...]) -> dict[str, Any]:
    """Null is refused when a spec is read, so it is not written either."""
    return {name: value for name, value in written.items() if name not in optional or value is not None}


_AGENT_OPTIONAL = ("prompt", "tools", "model", "max_turns", "maxTurns", "on_error", "onError")


class NoData(SpecModel):
    pass


class TriggerNode(NodeFields):
    kind: Literal["trigger"]
    data: NoData


class AgentData(SpecModel):
    agent_slug: Slug | None
    skills: list[Slug] = []
    harness: HarnessId | None = None
    """The harness this step must run in. None means the harness of the run."""
    require_plan_approval: bool = True
    sdlc_step: SdlcStep | None = None
    context: StepContext = "auto"
    """Whether the step gets a context package. A number is a budget of its own, in tokens."""
    output_var: Variable | None = None
    # A spec from before these settings has none of them, and stays as it is.
    prompt: Annotated[str, StringConstraints(min_length=1, max_length=20_000)] | None = None
    """What the agent works on, with values as in app/workflows/prompts.py. None means the output of the step before."""
    tools: Annotated[list[ToolName], Field(max_length=100)] | None = None
    """The only tools of its agent that it may use here. None means all of them."""
    model: Annotated[str, StringConstraints(min_length=1, max_length=300)] | None = None
    """Comes before the model of the agent."""
    max_turns: Annotated[int, Field(ge=1, le=50)] | None = None
    """How often the agent may ask the model in this step."""
    on_error: Literal["continue"] | None = None
    """The run goes on when the agent could not do the step. None means that it ends."""

    _not_null = field_validator("prompt", "tools", "model", "max_turns", "on_error", mode="before")(_left_out)

    @model_serializer(mode="wrap")
    def _leave_out_what_is_not_set(self, serialize: SerializerFunctionWrapHandler) -> dict[str, Any]:
        return _without(serialize(self), _AGENT_OPTIONAL)


class AgentNode(NodeFields):
    kind: Literal["agent"]
    data: AgentData


class GateData(SpecModel):
    sdlc_step: SdlcStep | None = None
    """None means the stage of the agent step before the gate."""
    tests: GateTests | None = None
    """Whether the gate looks at the tests of the project. None leaves it to the policy."""
    output_var: Variable | None = None


class GateNode(NodeFields):
    kind: Literal["gate"]
    data: GateData


class ApprovalData(SpecModel):
    question: Annotated[str, StringConstraints(min_length=1, max_length=2_000)]
    output_var: Variable | None = None


class ApprovalNode(NodeFields):
    kind: Literal["approval"]
    data: ApprovalData


class ConditionData(SpecModel):
    branch: Branch
    predicate: Annotated[str, StringConstraints(min_length=1, max_length=2_000)] | None


class ConditionNode(NodeFields):
    kind: Literal["condition"]
    data: ConditionData


class SetVariableData(SpecModel):
    variable: Variable
    value: str


class SetVariableNode(NodeFields):
    kind: Literal["set-variable"]
    data: SetVariableData


class GotoData(SpecModel):
    target_id: NodeId


class GotoNode(NodeFields):
    kind: Literal["goto"]
    data: GotoData


class EndNode(NodeFields):
    kind: Literal["end"]
    data: NoData


WorkflowNode = Annotated[
    TriggerNode | AgentNode | GateNode | ApprovalNode | ConditionNode | SetVariableNode | GotoNode | EndNode,
    Field(discriminator="kind"),
]


class WorkflowEdge(SpecModel):
    source: Annotated[str, StringConstraints(min_length=1)]
    target: Annotated[str, StringConstraints(min_length=1)]


class RunBudget(SpecModel):
    """Limits that stop a run that loops or hangs."""

    max_steps: PositiveInt
    timeout_ms: PositiveInt
    """Working time. Waiting for a person does not count."""
    max_tokens: PositiveInt | None
    """None means no limit."""


_OPTIONAL = ("check_environment", "checkEnvironment")


class WorkflowSpec(SpecModel):
    spec_version: Literal[1]
    name: Annotated[str, StringConstraints(min_length=1, max_length=100)]
    description: Annotated[str, StringConstraints(max_length=2_000)]
    nodes: list[WorkflowNode]
    edges: list[WorkflowEdge]
    budget: RunBudget
    check_environment: bool | None = None
    """Whether the run waits at its start until the environment is ready. None leaves it to the project."""

    @model_serializer(mode="wrap")
    def _leave_out_what_is_not_set(self, serialize: SerializerFunctionWrapHandler) -> dict[str, Any]:
        return _without(serialize(self), _OPTIONAL)

    _not_null = field_validator("check_environment", mode="before")(_left_out)

    @field_validator("spec_version", mode="before")
    @classmethod
    def _true_is_not_a_version(cls, value: object) -> object:
        if isinstance(value, bool):  # In Python, True == 1.
            raise ValueError("The version is a number.")
        return value


def parse_spec(raw: Mapping[str, Any]) -> WorkflowSpec:
    """The spec in a JSON value. Raises pydantic's ValidationError when its shape is wrong."""
    return WorkflowSpec.model_validate(raw)
