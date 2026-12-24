"""Databases for the tests that need Postgres. They are skipped when DATABASE_URL is not set; CI sets it."""

import os
import re
import uuid
from collections.abc import Iterator
from pathlib import Path

import psycopg
import pytest

MIGRATIONS = Path(__file__).parents[3] / "apps" / "api" / "migrations"


def _url(name: str) -> str:
    return re.sub(r"/[^/?]*(\?.*)?$", rf"/{name}\1", os.environ["DATABASE_URL"])


@pytest.fixture(scope="session")
def migrated() -> Iterator[str]:
    """The name of a database with every migration of the API, to copy."""
    if not os.environ.get("DATABASE_URL"):
        pytest.skip("DATABASE_URL is not set")
    name = f"adlc_test_{uuid.uuid4().hex}"
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as admin:
        admin.execute(f'CREATE DATABASE "{name}"'.encode())
        try:
            with psycopg.connect(_url(name)) as connection:
                for file in sorted(MIGRATIONS.glob("*.sql")):
                    for statement in file.read_text(encoding="utf-8").split("--> statement-breakpoint"):
                        if statement.strip():
                            connection.execute(statement.encode())
            yield name
        finally:
            admin.execute(f'DROP DATABASE "{name}" WITH (FORCE)'.encode())


@pytest.fixture
def database(migrated: str) -> Iterator[str]:
    """The URL of an empty database of its own for one test."""
    name = f"adlc_test_{uuid.uuid4().hex}"
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as admin:
        admin.execute(f'CREATE DATABASE "{name}" TEMPLATE "{migrated}"'.encode())
        try:
            yield _url(name)
        finally:
            admin.execute(f'DROP DATABASE "{name}" WITH (FORCE)'.encode())
