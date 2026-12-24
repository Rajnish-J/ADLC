"""What the run routes refuse before they reach a run. No database is needed."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config import load_config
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
