"""The steps of a diagnosis as a graph (ADR 0008).

    collect -> timeline -> rules -> rank -> check -> END
                                 \\__________/
                              without a model

It keeps no checkpoints: everything it needs is in the database, and it takes seconds. After a restart it starts again.
"""

import asyncio
import logging
from collections.abc import Awaitable, Callable
from typing import Any, Literal, TypedDict

from langgraph.graph import END, START, StateGraph

from app.ai.client import AiClient
from app.ai.wire import AiError
from app.diagnosis.model import Cause, Material, NoAiReason, Piece, Report
from app.diagnosis.ranking import NoRanking, rank
from app.diagnosis.rules import find_causes
from app.diagnosis.timeline import build_timeline

logger = logging.getLogger(__name__)

RANK_SECONDS = 90.0
"""How long the model may take for everything."""

Collect = Callable[[], Awaitable[Material]]


class State(TypedDict, total=False):
    material: Material
    pieces: list[Piece]
    candidates: list[Cause]
    causes: list[Cause]
    model: str | None
    no_ai_reason: NoAiReason | None
    tokens_in: int
    tokens_out: int


def build_graph(collect: Collect, ai: AiClient | None, rank_seconds: float = RANK_SECONDS) -> Any:
    async def collected(state: State) -> State:
        return {"material": await collect()}

    async def timeline(state: State) -> State:
        # A long log takes a moment. Others must not wait for it.
        return {"pieces": await asyncio.to_thread(build_timeline, state["material"])}

    async def rules(state: State) -> State:
        candidates = await asyncio.to_thread(find_causes, state["pieces"], state["material"])
        reason: NoAiReason | None = None
        if ai is None:
            reason = "not_configured"
        elif not state["material"].may_use_ai:
            reason = "not_allowed"
        return {"candidates": candidates, "causes": candidates, "model": None, "no_ai_reason": reason}

    def with_model(state: State) -> Literal["rank", "check"]:
        # The only way to the model. Without a yes of the owner, no evidence gets there.
        return "rank" if state["no_ai_reason"] is None and state["pieces"] else "check"

    async def ranked(state: State) -> State:
        assert ai is not None
        try:
            async with asyncio.timeout(rank_seconds):
                causes, usage = await rank(ai, state["pieces"], state["candidates"])
        except (AiError, NoRanking, TimeoutError) as error:
            logger.warning("A diagnosis goes on without the model: %s", type(error).__name__)
            return {"no_ai_reason": "failed"}
        return {
            "causes": causes,
            "model": ai.chat_model,
            "tokens_in": usage.prompt_tokens,
            "tokens_out": usage.completion_tokens,
        }

    async def check(state: State) -> State:
        """Whoever found a cause: it must cite something, and only what exists."""
        numbers = {piece.number for piece in state["pieces"]}
        causes = [cause for cause in state["causes"] if cause.evidence and set(cause.evidence) <= numbers]
        reason = state["no_ai_reason"]
        if state["model"] is None and reason is None:
            # There was no evidence to ask about.
            reason = "failed"
        return {"causes": causes, "no_ai_reason": reason}

    graph = StateGraph(State)
    graph.add_node("collect", collected)
    graph.add_node("timeline", timeline)
    graph.add_node("rules", rules)
    graph.add_node("rank", ranked)
    graph.add_node("check", check)
    graph.add_edge(START, "collect")
    graph.add_edge("collect", "timeline")
    graph.add_edge("timeline", "rules")
    graph.add_conditional_edges("rules", with_model)
    graph.add_edge("rank", "check")
    graph.add_edge("check", END)
    return graph.compile()


async def diagnose(collect: Collect, ai: AiClient | None, rank_seconds: float = RANK_SECONDS) -> Report:
    state: State = await build_graph(collect, ai, rank_seconds).ainvoke({})
    return Report(
        timeline=state["pieces"],
        causes=state["causes"],
        model=state["model"],
        no_ai_reason=state["no_ai_reason"],
        tokens_in=state.get("tokens_in", 0),
        tokens_out=state.get("tokens_out", 0),
        expires_at=state["material"].expires_at,
    )
