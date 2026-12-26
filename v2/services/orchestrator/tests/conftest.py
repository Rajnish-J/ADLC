"""Databases for the tests that need Postgres. They are skipped when DATABASE_URL is not set; CI sets it."""

import asyncio
import os
import re
import sys
import uuid
from collections.abc import Iterator
from pathlib import Path

import psycopg
import pytest

MIGRATIONS = Path(__file__).parents[3] / "apps" / "api" / "migrations"

if sys.platform == "win32":
    # psycopg cannot work with the default event loop of Windows. The service picks its own in app/__main__.py.
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())


def _url(name: str) -> str:
    return re.sub(r"/[^/?]*(\?.*)?$", rf"/{name}\1", os.environ["DATABASE_URL"])


@pytest.fixture(scope="session")
def migrations() -> bytes:
    """Every migration of the API as one query, so that a hosted database gets them in a single round trip."""
    return "\n".join(file.read_text(encoding="utf-8") for file in sorted(MIGRATIONS.glob("*.sql"))).encode()


@pytest.fixture
def database(migrations: bytes) -> Iterator[str]:
    """The URL of a migrated database without rows, for one test.

    It is not copied from a template: hosted Postgres (Neon) has sessions of its own in each database, and Postgres
    refuses to copy a database that is in use.
    """
    if not os.environ.get("DATABASE_URL"):
        pytest.skip("DATABASE_URL is not set")
    name = f"adlc_test_{uuid.uuid4().hex}"
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as admin:
        admin.execute(f'CREATE DATABASE "{name}"'.encode())
        try:
            with psycopg.connect(_url(name)) as connection:
                connection.execute(migrations)
            yield _url(name)
        finally:
            admin.execute(f'DROP DATABASE "{name}" WITH (FORCE)'.encode())
