import json
from pathlib import Path
from typing import Any

import pytest

from app.config import AiSettings, EnvError, load_config

# Shared with packages/core/src/env.test.ts.
CASES: list[dict[str, Any]] = json.loads(
    (Path(__file__).parents[3] / "tests" / "env-cases.json").read_text(encoding="utf-8")
)
REQUIRED = {"DATABASE_URL": "postgres://u:p@db/db", "ORCHESTRATOR_TOKEN": "t"}


@pytest.mark.parametrize("case", CASES, ids=lambda case: case["name"])
def test_shared_case(case: dict[str, Any]) -> None:
    if case["problems"]:
        with pytest.raises(EnvError) as caught:
            load_config(case["env"])
        assert caught.value.problems == case["problems"]
    else:
        assert list(load_config(case["env"]).not_configured) == case["notConfigured"]


def test_reads_values() -> None:
    config = load_config(
        {
            **REQUIRED,
            "API_URL": "https://api.example.com",
            "AI_BASE_URL": "http://localhost:11434/v1",
            "AI_API_KEY": "k",
            "AI_CHAT_MODEL": "chat",
            "AI_CONTEXT_WINDOW": "128000",
        }
    )
    assert config.database_url == "postgres://u:p@db/db"
    assert config.orchestrator_token == "t"
    assert config.api_url == "https://api.example.com"
    assert config.ai == AiSettings("http://localhost:11434/v1", "k", "chat", None, 128000)


def test_error_does_not_leak_values() -> None:
    with pytest.raises(EnvError) as caught:
        load_config({"DATABASE_URL": "mysql://u:hunter2@db/db"})
    assert "hunter2" not in str(caught.value)


def test_reads_the_gate_policy_file() -> None:
    env = {"DATABASE_URL": "postgres://u:p@127.0.0.1:5432/db", "ORCHESTRATOR_TOKEN": "t"}
    assert load_config(env).gate_policy_file is None
    assert load_config({**env, "GATE_POLICY_FILE": "  "}).gate_policy_file is None
    assert load_config({**env, "GATE_POLICY_FILE": "/srv/gates.json"}).gate_policy_file == "/srv/gates.json"
