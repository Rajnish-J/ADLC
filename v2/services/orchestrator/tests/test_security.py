from typing import Annotated, Any

import pytest
from fastapi import Depends
from fastapi.testclient import TestClient

from app.config import load_config
from app.main import create_app, gateway_router
from app.security import TOKEN_HEADER, USER_HEADER, Caller, require_gateway

CONFIG = load_config({"DATABASE_URL": "postgres://u:p@127.0.0.1:1/db", "ORCHESTRATOR_TOKEN": "secret-token"})
USER_ID = "0b6f3c1e-5d0a-4f4e-9a52-2f7c7f0e8a11"


def client() -> TestClient:
    app = create_app(CONFIG)
    router = gateway_router()

    @router.get("/caller")
    async def caller(who: Annotated[Caller, Depends(require_gateway)]) -> dict[str, str]:
        return {"user_id": who.user_id}

    app.include_router(router)
    return TestClient(app)


def test_the_gateway_gets_the_caller() -> None:
    response = client().get("/caller", headers={TOKEN_HEADER: "secret-token", USER_HEADER: USER_ID})
    assert response.status_code == 200
    assert response.json() == {"user_id": USER_ID}


@pytest.mark.parametrize(
    ("headers", "message"),
    [
        ({USER_HEADER: USER_ID}, "This service only answers the platform gateway."),
        ({TOKEN_HEADER: "wrong", USER_HEADER: USER_ID}, "This service only answers the platform gateway."),
        ({TOKEN_HEADER: "secret-token"}, "Sign in required."),
        ({TOKEN_HEADER: "secret-token", USER_HEADER: "not-a-uuid"}, "Sign in required."),
    ],
    ids=["no token", "wrong token", "no user", "malformed user"],
)
def test_other_callers_are_refused(headers: dict[str, str], message: str) -> None:
    response = client().get("/caller", headers=headers)
    assert response.status_code == 401
    body: dict[str, Any] = response.json()
    assert body == {"error": "unauthorized", "message": message}


def test_health_needs_no_token() -> None:
    assert client().get("/health").status_code == 200


@pytest.mark.parametrize("path", ["/docs", "/redoc", "/openapi.json"])
def test_the_routes_are_not_described_to_anyone(path: str) -> None:
    assert client().get(path).status_code == 404


def test_the_app_reads_the_environment_when_it_starts(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgres://u:p@127.0.0.1:1/db")
    monkeypatch.setenv("ORCHESTRATOR_TOKEN", "from-env")
    app = create_app()
    with TestClient(app) as started:
        assert app.state.config.orchestrator_token == "from-env"
        assert started.get("/health").status_code == 200
