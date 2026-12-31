import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from app.workflows.spec import parse_spec

# packages/contracts/src/workflowSpec.test.ts runs the same cases against the contract.
CASES = json.loads((Path(__file__).parents[3] / "tests" / "workflow-cases.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", CASES["accepted"], ids=lambda case: case["name"])
def test_accepted(case: dict[str, Any]) -> None:
    parsed = parse_spec(case["spec"]).model_dump(mode="json", by_alias=True)
    for node in parsed["nodes"]:
        if node["position"] is None:  # The contract leaves it out.
            del node["position"]
    assert parsed == case.get("parsed", case["spec"])


@pytest.mark.parametrize("case", CASES["rejected"], ids=lambda case: case["name"])
def test_rejected(case: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        parse_spec(case["spec"])
