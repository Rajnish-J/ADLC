import asyncio
import json
from pathlib import Path
from typing import Any

import pytest
from fake_provider import Answer, fake_provider

from app.ai.client import AiClient, ChatResult, create_ai_client
from app.ai.wire import AiError, Message, TextDelta, ToolCall, ToolDefinition, Usage
from app.config import AiSettings

CASES = json.loads((Path(__file__).parents[3] / "tests" / "ai-stream-cases.json").read_text(encoding="utf-8"))
HI = [Message("user", "Hi")]
OK = Answer(CASES["streams"][0]["chunks"])


def settings(url: str) -> AiSettings:
    return AiSettings(
        base_url=url, api_key="secret-key", chat_model="chat-model", embedding_model=None, context_window=None
    )


def chat(url: str, timeout: float = 5, **request: Any) -> ChatResult:
    return asyncio.run(AiClient(settings(url), timeout).chat(request.pop("messages", HI), **request))


def failure(url: str, timeout: float = 5) -> AiError:
    with pytest.raises(AiError) as error:
        chat(url, timeout)
    return error.value


def test_there_is_no_client_when_ai_is_not_configured() -> None:
    assert create_ai_client(None) is None


@pytest.mark.parametrize("case", CASES["requests"], ids=lambda case: case["name"])
def test_request(case: dict[str, Any]) -> None:
    given = case["input"]
    messages = [
        Message(
            message["role"],
            message["content"],
            tuple(ToolCall(**call) for call in message.get("toolCalls", [])),
            message.get("toolCallId"),
        )
        for message in given["messages"]
    ]
    tools = [ToolDefinition(**tool) for tool in given.get("tools", [])]
    with fake_provider(lambda: OK) as provider:
        chat(provider.url, messages=messages, system=given.get("system"), tools=tools)
    [request] = provider.requests
    assert request.path == "/v1/chat/completions"
    assert request.headers["authorization"] == "Bearer secret-key"
    assert request.body == case["body"]


@pytest.mark.parametrize("case", CASES["streams"], ids=lambda case: case["name"])
def test_stream(case: dict[str, Any]) -> None:
    with fake_provider(lambda: Answer(case["chunks"])) as provider:
        if "error" in case:
            assert failure(provider.url).code == case["error"]
            return
        result = chat(provider.url)
    expected = case["expect"]
    assert result.text == expected["text"]
    assert result.finish_reason == expected["finishReason"]
    assert result.usage == Usage(expected["usage"]["promptTokens"], expected["usage"]["completionTokens"])
    assert [(call.name, call.arguments) for call in result.tool_calls] == [
        (call["name"], call["arguments"]) for call in expected["toolCalls"]
    ]
    for got, call in zip(result.tool_calls, expected["toolCalls"], strict=True):
        assert got.id == call["id"] if call["id"] else got.id.startswith("call_")


def test_text_arrives_before_the_answer_ends() -> None:
    chunk = 'data: {"choices":[{"delta":{"content":"one"}}]}\n\n'

    async def first(url: str) -> object:
        events = AiClient(settings(url), 5).stream_chat(HI)
        try:
            return await anext(events)
        finally:
            await events.aclose()

    with fake_provider(lambda: Answer([chunk], stall=True)) as provider:
        assert asyncio.run(first(provider.url)) == TextDelta("one")


def test_a_refusal_holds_neither_the_key_nor_what_the_provider_wrote() -> None:
    with fake_provider(lambda: Answer(['{"error":"bad secret-key"}'], status=401)) as provider:
        error = failure(provider.url)
    assert (error.code, error.status) == ("rejected", 401)
    assert "secret-key" not in str(error)


def test_a_redirect_is_not_followed() -> None:
    with fake_provider(lambda: Answer(status=307, headers={"location": "/elsewhere"})) as provider:
        assert failure(provider.url).code == "rejected"
    assert len(provider.requests) == 1


def test_a_provider_that_is_not_there() -> None:
    assert failure("http://127.0.0.1:1/v1").code == "unreachable"


def test_a_stream_that_stalls() -> None:
    with fake_provider(lambda: Answer(['data: {"choices":[]}\n\n'], stall=True)) as provider:
        assert failure(provider.url, timeout=0.2).code == "timeout"
