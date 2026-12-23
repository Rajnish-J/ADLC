import tomllib
from pathlib import Path

from app import SERVICE_NAME


def test_service_name_matches_the_project() -> None:
    pyproject = Path(__file__).parents[1] / "pyproject.toml"
    assert tomllib.loads(pyproject.read_text(encoding="utf-8"))["project"]["name"] == SERVICE_NAME
