from pathlib import Path
from typing import get_args

import pytest

from app.config import EnvError
from app.gates.policy import DEFAULT_POLICY, RUBRICS, EvaluatorName, load_policy
from app.workflows.spec import SdlcStep


def policy_file(tmp_path: Path, text: str) -> str:
    path = tmp_path / "gates.json"
    path.write_text(text, encoding="utf-8")
    return str(path)


def test_the_defaults_cover_every_stage_and_fail_closed() -> None:
    assert load_policy(None) is DEFAULT_POLICY
    assert DEFAULT_POLICY.fail_closed
    assert set(DEFAULT_POLICY.steps) == set(get_args(SdlcStep))
    assert set(RUBRICS) == set(get_args(EvaluatorName))


def test_a_file_replaces_the_stages_it_names(tmp_path: Path) -> None:
    text = '{"failClosed": false, "steps": {"review": [{"name": "coherence", "threshold": 4, "required": true}]}}'
    policy = load_policy(policy_file(tmp_path, text))
    assert not policy.fail_closed
    assert [(rule.name, rule.threshold) for rule in policy.steps["review"]] == [("coherence", 4)]
    assert policy.steps["design"] == DEFAULT_POLICY.steps["design"]


def test_an_empty_file_changes_nothing(tmp_path: Path) -> None:
    assert load_policy(policy_file(tmp_path, "{}")) == DEFAULT_POLICY


RULE = '{"name": "coherence", "threshold": 3, "required": true}'


@pytest.mark.parametrize(
    "text",
    [
        "not json",
        '{"failClosed": "no"}',
        '{"fail_closed": false}',
        '{"other": 1}',
        '{"steps": {"deploy": [' + RULE + "]}}",
        '{"steps": {"review": []}}',
        '{"steps": {"review": [' + RULE + ", " + RULE + "]}}",
        '{"steps": {"review": [{"name": "vibes", "threshold": 3, "required": true}]}}',
        '{"steps": {"review": [{"name": "coherence", "threshold": 6, "required": true}]}}',
        '{"steps": {"review": [{"name": "coherence", "threshold": 3}]}}',
    ],
)
def test_a_wrong_file_is_refused(tmp_path: Path, text: str) -> None:
    with pytest.raises(EnvError, match="GATE_POLICY_FILE"):
        load_policy(policy_file(tmp_path, text))


def test_a_missing_file_is_refused(tmp_path: Path) -> None:
    with pytest.raises(EnvError, match="cannot be read"):
        load_policy(str(tmp_path / "nowhere.json"))
