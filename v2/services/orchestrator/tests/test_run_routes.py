"""What the run routes refuse before they reach a run. No database is needed."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config import load_config
from app.harness.routes import EvidenceItem
from app.main import create_app
from app.security import TOKEN_HEADER, USER_HEADER

RUN = "/runs/0b6f3c1e-5d0a-4f4e-9a52-2f7c7f0e8a11"
HEADERS = {TOKEN_HEADER: "secret-token", USER_HEADER: "0b6f3c1e-5d0a-4f4e-9a52-2f7c7f0e8a11"}
CONFIG = load_config({"DATABASE_URL": "postgres://u:p@127.0.0.1:1/db", "ORCHESTRATOR_TOKEN": "secret-token"})


@pytest.mark.parametrize("path", ["/runs", f"{RUN}/claim", f"{RUN}/cancel", f"{RUN}/approval"])
def test_only_the_gateway_may_call(path: str) -> None:
    with TestClient(create_app(CONFIG)) as client:
        assert client.post(path, json={}).status_code == 401


@pytest.mark.parametrize(
    ("path", "body", "field"),
    [
        ("/runs", {"projectId": "x"}, "projectId"),
        (f"{RUN}/claim", {"clientId": "short"}, "clientId"),
        (f"{RUN}/claim", {"clientId": "window-1234\n"}, "clientId"),
        (f"{RUN}/approval", {"stepId": "a-1", "approved": "yes"}, "approved"),
        ("/runs/not-a-uuid/cancel", {}, "run_id"),
    ],
)
def test_a_bad_request_gets_the_shared_envelope(path: str, body: Any, field: str) -> None:
    with TestClient(create_app(CONFIG)) as client:
        response = client.post(path, json=body, headers=HEADERS)
    assert response.status_code == 400
    answer = response.json()
    assert answer["error"] == "invalid_request"
    assert field in [detail["path"] for detail in answer["details"]]


SUBMIT = f"{RUN}/assignments/0b6f3c1e-5d0a-4f4e-9a52-2f7c7f0e8a11/submit"
WINDOW = "/harness-windows/window-1234"
EVIDENCE = f"{RUN}/evidence"
EVENT = {"id": "0b6f3c1e-5d0a-4f4e-9a52-2f7c7f0e8a11", "at": "2026-01-01T00:00:00Z", "type": "file.changed"}
SESSION = "/debug-sessions/0b6f3c1e-5d0a-4f4e-9a52-2f7c7f0e8a11"
TEST_RUN = f"{RUN}/test-runs"
CI_TEST_RUN = f"{RUN}/ci-test-runs"
BATCH = {"clientId": "window-1234", "keepDays": 30, "events": [EVENT]}


def test_a_kind_of_evidence_can_be_one_word() -> None:
    assert EvidenceItem.model_validate({**EVENT, "type": "usage"}).type == "usage"


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("PUT", WINDOW),
        ("DELETE", WINDOW),
        ("POST", f"{RUN}/next"),
        ("POST", SUBMIT),
        ("POST", EVIDENCE),
        ("DELETE", EVIDENCE),
        ("POST", TEST_RUN),
        ("POST", CI_TEST_RUN),
        ("POST", f"{RUN}/debug-sessions"),
        ("POST", f"{SESSION}/diagnose"),
        ("POST", f"{SESSION}/rating"),
        ("POST", f"{SESSION}/close"),
    ],
)
def test_only_the_gateway_may_use_the_harness_routes(method: str, path: str) -> None:
    with TestClient(create_app(CONFIG)) as client:
        assert client.request(method, path, json={}).status_code == 401


@pytest.mark.parametrize(
    ("method", "path", "body", "field"),
    [
        ("PUT", WINDOW, {"harnesses": []}, "harnesses"),
        ("POST", TEST_RUN, {"clientId": "window-1234", "exitCode": 2**40}, "exitCode"),
        ("POST", TEST_RUN, {"clientId": "window-1234", "output": "x"}, "output"),
        ("POST", TEST_RUN, {}, "clientId"),
        ("POST", CI_TEST_RUN, {"clientId": "window-1234"}, "clientId"),
        ("POST", f"{RUN}/debug-sessions", {"trigger": "tests_failed"}, "trigger"),
        ("POST", f"{SESSION}/rating", {"diagnosisId": "x", "verdict": "right"}, "diagnosisId"),
        ("POST", f"{SESSION}/close", {"status": "diagnosed"}, "status"),
        ("PUT", WINDOW, {"harnesses": ["Claude Code"]}, "harnesses.0"),
        ("PUT", "/harness-windows/short", {"harnesses": ["copilot"]}, "client_id"),
        ("DELETE", "/harness-windows/short", None, "client_id"),
        ("POST", f"{RUN}/next", {"clientId": "window-1234"}, "harness"),
        ("POST", SUBMIT, {"clientId": "window-1234", "toolCalls": -1}, "toolCalls"),
        ("POST", SUBMIT, {"clientId": "window-1234", "secret": "x"}, "secret"),
        ("POST", EVIDENCE, {**BATCH, "keepDays": 91}, "keepDays"),
        ("POST", EVIDENCE, {**BATCH, "events": []}, "events"),
        ("POST", EVIDENCE, {**BATCH, "events": [{**EVENT, "at": "2026-01-01T00:00:00"}]}, "events.0.at"),
        ("POST", EVIDENCE, {**BATCH, "events": [{**EVENT, "headers": {}}]}, "events.0.headers"),
        ("POST", EVIDENCE, {**BATCH, "events": [{**EVENT, "type": "usage."}]}, "events.0.type"),
    ],
)
def test_a_bad_harness_request_is_refused(method: str, path: str, body: Any, field: str) -> None:
    with TestClient(create_app(CONFIG)) as client:
        response = client.request(method, path, json=body, headers=HEADERS)
    assert response.status_code == 400
    assert field in [detail["path"] for detail in response.json()["details"]]
