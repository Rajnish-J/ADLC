"""The mirrors in app/db/tables.py must match the schema that the API owns.

The latest Drizzle snapshot (apps/api/migrations/meta) is the reference: CI fails when schema.ts changes without a new
migration and snapshot, so the snapshot always describes schema.ts. No database is needed.
"""

import json
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import BigInteger, Boolean, Column, Date, DateTime, Double, Integer, SmallInteger, Table, Text
from sqlalchemy.dialects import postgresql
from sqlalchemy.types import TypeEngine

from app.db.tables import metadata

META = Path(__file__).parents[3] / "apps" / "api" / "migrations" / "meta"


def latest_snapshot() -> dict[str, Any]:
    journal = json.loads((META / "_journal.json").read_text(encoding="utf-8"))
    idx = max(entry["idx"] for entry in journal["entries"])
    snapshot: dict[str, Any] = json.loads((META / f"{idx:04d}_snapshot.json").read_text(encoding="utf-8"))
    return snapshot


SNAPSHOT = latest_snapshot()
TABLES = sorted(metadata.tables.values(), key=lambda table: table.name)


def drizzle_type(sql_type: TypeEngine[Any]) -> str:
    """The type name Drizzle writes in its snapshot. The mapping follows the Types table in SCHEMA.md."""
    if isinstance(sql_type, postgresql.ENUM):
        assert sql_type.name is not None
        return sql_type.name
    if isinstance(sql_type, postgresql.ARRAY):
        return f"{drizzle_type(sql_type.item_type)}[]"
    if isinstance(sql_type, DateTime):
        return "timestamp with time zone" if sql_type.timezone else "timestamp"
    simple: list[tuple[type[TypeEngine[Any]], str]] = [
        (postgresql.UUID, "uuid"),
        (postgresql.JSONB, "jsonb"),
        (Text, "text"),
        (SmallInteger, "smallint"),
        (BigInteger, "bigint"),
        (Integer, "integer"),
        (Double, "double precision"),
        (Boolean, "boolean"),
        (Date, "date"),
    ]
    for kind, name in simple:
        if isinstance(sql_type, kind):
            return name
    raise AssertionError(f"No Drizzle type for {sql_type!r}: add it here and to SCHEMA.md.")


def drizzle_table(table: Table) -> dict[str, Any]:
    found: dict[str, Any] | None = SNAPSHOT["tables"].get(f"public.{table.name}")
    assert found is not None, f"{table.name} is mirrored in app/db/tables.py but is not in the Drizzle schema."
    return found


def drizzle_primary_key(snapshot_table: dict[str, Any]) -> list[str]:
    composite = list(snapshot_table["compositePrimaryKeys"].values())
    if composite:
        columns: list[str] = composite[0]["columns"]
        return sorted(columns)
    return sorted(name for name, column in snapshot_table["columns"].items() if column["primaryKey"])


def test_the_latest_snapshot_is_read() -> None:
    assert SNAPSHOT["dialect"] == "postgresql"
    assert TABLES, "app/db/tables.py mirrors no table."


@pytest.mark.parametrize("table", TABLES, ids=lambda table: table.name)
def test_columns_match(table: Table) -> None:
    snapshot_columns = drizzle_table(table)["columns"]
    problems: list[str] = []
    column: Column[Any]
    for column in table.columns:
        expected = snapshot_columns.get(column.name)
        if expected is None:
            problems.append(f"{table.name}.{column.name} is not in the Drizzle schema")
            continue
        if drizzle_type(column.type) != expected["type"]:
            problems.append(
                f"{table.name}.{column.name} is {drizzle_type(column.type)}, Drizzle has {expected['type']}"
            )
        if column.nullable == expected["notNull"]:
            problems.append(
                f"{table.name}.{column.name} nullable={column.nullable}, Drizzle notNull={expected['notNull']}"
            )
    assert not problems, "\n".join(problems)


@pytest.mark.parametrize("table", TABLES, ids=lambda table: table.name)
def test_primary_key_matches(table: Table) -> None:
    assert sorted(column.name for column in table.primary_key) == drizzle_primary_key(drizzle_table(table))


def test_enum_values_match() -> None:
    enums = {
        column.type.name: list(column.type.enums)
        for table in TABLES
        for column in table.columns
        if isinstance(column.type, postgresql.ENUM)
    }
    assert enums
    for name, values in enums.items():
        assert values == SNAPSHOT["enums"][f"public.{name}"]["values"], f"enum {name}"
