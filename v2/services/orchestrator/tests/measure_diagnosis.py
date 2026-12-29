"""Measures the diagnosis on prepared failures whose cause is known.

    uv run python tests/measure_diagnosis.py         the fixed rules
    uv run python tests/measure_diagnosis.py --ai    with the model of AI_BASE_URL, which costs money

A case counts when the true cause is among the first three. The cases with `isLater` were written when the rules were
done, and the rules were not changed for them. So they say more about failures that nobody thought of.
"""

import asyncio
import json
import os
import re
import sys
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).parents[1]))

from app.ai.client import AiClient, create_ai_client  # noqa: E402
from app.config import load_config  # noqa: E402
from app.diagnosis.graph import diagnose  # noqa: E402
from app.diagnosis.model import Cause, Failure, Log, Material, Note, Report, Request  # noqa: E402

CASES: list[dict[str, Any]] = json.loads((Path(__file__).parent / "diagnosis-cases.json").read_text(encoding="utf-8"))
START = datetime(2026, 12, 1, 10, tzinfo=UTC)
GOAL = 0.8


def material_of(case: dict[str, Any], *, may_use_ai: bool = False) -> Material:
    def at(seconds: float) -> datetime:
        return START + timedelta(seconds=seconds)

    return Material(
        started_at=START,
        finished_at=at(61),
        failures=tuple(
            Failure(entry["name"], entry["file"], entry["error"], entry["stack"], at(entry["ended"]), entry["ms"])
            for entry in case.get("failures", [])
        ),
        exit_code=case.get("exitCode", 1),
        problem=case.get("problem"),
        output=case.get("output", ""),
        requests=tuple(
            Request(at(entry["at"]), entry["method"], entry["url"], entry["status"], entry["ms"])
            for entry in case.get("requests", [])
        ),
        console=tuple(Note(at(entry["at"]), entry["text"]) for entry in case.get("console", [])),
        logs=tuple(Log(entry["text"], entry["path"]) for entry in case.get("logs", [])),
        changes=tuple((path, None) for path in case.get("changes", [])),
        healthy=case.get("healthy"),
        may_use_ai=may_use_ai,
    )


def is_right(case: dict[str, Any], cause: Cause) -> bool:
    """For the rules. What a model says is in its own words, so a person has to compare that."""
    return cause.kind == case["cause"] and re.search(case.get("title", ""), cause.title) is not None


@dataclass(frozen=True)
class Outcome:
    case: dict[str, Any]
    report: Report
    place: int | None
    """Where the true cause is in the list, from 1."""


async def measure(ai: AiClient | None = None) -> list[Outcome]:
    outcomes = []
    for case in CASES:

        async def collect(case: dict[str, Any] = case) -> Material:
            return material_of(case, may_use_ai=ai is not None)

        report = await diagnose(collect, ai)
        places = [place for place, cause in enumerate(report.causes, 1) if is_right(case, cause)]
        outcomes.append(Outcome(case, report, places[0] if places else None))
    return outcomes


def share(outcomes: list[Outcome], first: int = 3) -> float:
    return sum(1 for outcome in outcomes if outcome.place and outcome.place <= first) / len(outcomes)


def main() -> None:
    ai = create_ai_client(load_config(os.environ).ai) if "--ai" in sys.argv else None
    outcomes = asyncio.run(measure(ai))
    for outcome in outcomes:
        print(f"{outcome.place or '-'}  {outcome.case['name']}  [{outcome.case['cause']}]")
        if "-v" in sys.argv or ai or not outcome.place:
            for cause in outcome.report.causes:
                print(f"     {cause.confidence:6} {cause.kind or 'model'}: {cause.title} {cause.evidence}")
        if "-v" in sys.argv:
            for piece in outcome.report.timeline:
                print(
                    f"       {piece.number}. {piece.at:%H:%M:%S.%f} " if piece.at else f"       {piece.number}. ",
                    end="",
                )
                print(f"{piece.source}: {piece.text}")
    if ai:
        print("\nCompare the causes of the model with the true ones by hand: they are in its own words.")
        return
    later = [outcome for outcome in outcomes if outcome.case.get("isLater")]
    print()
    for what, some in (("All", outcomes), ("Written after the rules", later)):
        print(f"{what}: {share(some, 1):.0%} first, {share(some):.0%} among the first three, of {len(some)}.")


if __name__ == "__main__":
    main()
