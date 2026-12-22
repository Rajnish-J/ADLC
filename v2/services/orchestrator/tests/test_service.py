import subprocess
import sys
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app


def test_health() -> None:
    response = TestClient(create_app()).get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "service": "adlc-orchestrator"}


def test_missing_settings_stop_the_service_with_a_message() -> None:
    result = subprocess.run(
        [sys.executable, "-m", "app", "--reload"],
        cwd=Path(__file__).parents[1],
        env={},
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert result.returncode == 1
    assert "DATABASE_URL is required." in result.stderr
    assert "Traceback" not in result.stderr
