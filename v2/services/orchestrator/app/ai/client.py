"""The orchestrator's client of the AI provider, for the workflow gate and anything else that needs a model.

It works with any provider that speaks the OpenAI wire format (ADR 0007). Embeddings and the model list are the API's
job, so they are only in apps/api/src/ai/client.ts.
"""

from collections.abc import AsyncGenerator, Sequence
from contextlib import aclosing
from dataclasses import dataclass

import httpx2

from app.ai.wire import (
    AiError,
    ChatEvent,
    Completion,
    Done,
    Message,
    SseParser,
    TextDelta,
    ToolCall,
    ToolCallEvent,
    ToolDefinition,
    Usage,
    bad_response,
    chat_body,
)
from app.config import AiSettings

TIMEOUT_SECONDS = 60.0
"""How long the provider may stay silent."""


@dataclass(frozen=True)
class ChatResult:
    text: str
    tool_calls: tuple[ToolCall, ...]
    finish_reason: str | None
    usage: Usage


class AiClient:
    def __init__(self, settings: AiSettings, timeout: float = TIMEOUT_SECONDS) -> None:
        self.chat_model = settings.chat_model
        self.context_window = settings.context_window
        self._url = f"{settings.base_url.rstrip('/')}/chat/completions"
        self._headers = {"authorization": f"Bearer {settings.api_key}"}
        self._timeout = timeout

    async def stream_chat(
        self,
        messages: Sequence[Message],
        *,
        system: str | None = None,
        tools: Sequence[ToolDefinition] = (),
        model: str | None = None,
    ) -> AsyncGenerator[ChatEvent]:
        """The answer as it arrives: text first, then each tool call, then one `Done`.

        A caller that stops early closes the connection with `contextlib.aclosing`.
        """
        body = chat_body(model or self.chat_model, messages, system, tools)
        parser = SseParser()
        completion = Completion()
        try:
            # Redirects are not followed, so the key and the conversation go nowhere else.
            async with (
                httpx2.AsyncClient(timeout=self._timeout) as http,
                http.stream("POST", self._url, json=body, headers=self._headers) as response,
            ):
                if not response.is_success:
                    status = response.status_code
                    raise AiError("rejected", f"The AI provider refused the request (HTTP {status}).", status)
                async for text in response.aiter_text():
                    for data in parser.push(text):
                        if delta := completion.add(data):
                            yield TextDelta(delta)
                for data in parser.end():
                    if delta := completion.add(data):
                        yield TextDelta(delta)
        except httpx2.TimeoutException:
            raise AiError("timeout", "The AI provider did not answer in time.") from None
        except httpx2.DecodingError:
            raise bad_response() from None
        except (httpx2.HTTPError, httpx2.InvalidURL):
            raise AiError("unreachable", "The AI provider is not reachable.") from None
        for event in completion.end():
            yield event

    async def chat(
        self,
        messages: Sequence[Message],
        *,
        system: str | None = None,
        tools: Sequence[ToolDefinition] = (),
        model: str | None = None,
    ) -> ChatResult:
        """The whole answer at once."""
        text: list[str] = []
        calls: list[ToolCall] = []
        finish_reason: str | None = None
        usage = Usage()
        async with aclosing(self.stream_chat(messages, system=system, tools=tools, model=model)) as events:
            async for event in events:
                match event:
                    case TextDelta():
                        text.append(event.text)
                    case ToolCallEvent():
                        calls.append(event.call)
                    case Done():
                        finish_reason, usage = event.finish_reason, event.usage
        return ChatResult("".join(text), tuple(calls), finish_reason, usage)


def create_ai_client(settings: AiSettings | None, timeout: float = TIMEOUT_SECONDS) -> AiClient | None:
    """The client, or None when AI is not configured."""
    return None if settings is None else AiClient(settings, timeout)
