"""The OpenAI Chat Completions wire format, and the only place that deals with how providers differ (ADR 0007).

apps/api/src/ai/wire.ts follows the same rules. tests/ai-stream-cases.json is run against both, so change them together.
"""

import json
import uuid
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Literal


class AiError(Exception):
    """A failure of the AI provider. The message never holds the key, the prompt or what the provider wrote."""

    def __init__(
        self,
        code: Literal["unreachable", "timeout", "rejected", "bad_response"],
        message: str,
        status: int | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.status = status


def bad_response() -> AiError:
    return AiError("bad_response", "The AI provider did not give a usable answer.")


@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    arguments: str
    """The JSON text the model wrote. It is not checked here: check it against the tool's schema before use."""


@dataclass(frozen=True)
class Message:
    role: Literal["user", "assistant", "tool"]
    content: str
    tool_calls: tuple[ToolCall, ...] = ()
    """Only for the assistant."""
    tool_call_id: str | None = None
    """Only for a tool result: the call it answers."""


@dataclass(frozen=True)
class ToolDefinition:
    name: str
    description: str
    parameters: Mapping[str, Any]
    """A JSON Schema of the arguments."""


@dataclass(frozen=True)
class Usage:
    """Zero where the provider does not say."""

    prompt_tokens: int = 0
    completion_tokens: int = 0


@dataclass(frozen=True)
class TextDelta:
    text: str


@dataclass(frozen=True)
class ToolCallEvent:
    call: ToolCall


@dataclass(frozen=True)
class Done:
    finish_reason: str | None
    usage: Usage


ChatEvent = TextDelta | ToolCallEvent | Done


def _wire_message(message: Message) -> dict[str, Any]:
    if message.role == "tool":
        return {"role": "tool", "content": message.content, "tool_call_id": message.tool_call_id}
    wire: dict[str, Any] = {"role": message.role, "content": message.content}
    if message.role == "assistant" and message.tool_calls:
        wire["tool_calls"] = [
            {"id": call.id, "type": "function", "function": {"name": call.name, "arguments": call.arguments}}
            for call in message.tool_calls
        ]
    return wire


def chat_body(
    model: str, messages: Sequence[Message], system: str | None = None, tools: Sequence[ToolDefinition] = ()
) -> dict[str, Any]:
    """The body of POST /chat/completions.

    It holds only what every provider accepts: no temperature, strict, response_format, n, seed or message names, and no
    tool_choice other than auto.
    """
    body: dict[str, Any] = {
        "model": model,
        "messages": [
            *([{"role": "system", "content": system}] if system else []),
            *(_wire_message(message) for message in messages),
        ],
        "stream": True,
        "stream_options": {"include_usage": True},
    }
    if tools:
        body["tools"] = [
            {
                "type": "function",
                "function": {"name": tool.name, "description": tool.description, "parameters": dict(tool.parameters)},
            }
            for tool in tools
        ]
        body["tool_choice"] = "auto"
    return body


class SseParser:
    """Server-sent events, which arrive cut at any point. Gives the data of every complete event."""

    def __init__(self) -> None:
        self._rest = ""
        self._data: list[str] = []

    def push(self, text: str) -> list[str]:
        *lines, self._rest = (self._rest + text).split("\n")
        return [event for line in lines for event in self._line(line)]

    def end(self) -> list[str]:
        """What is left when the stream ends without an empty line."""
        events = self._line(self._rest) if self._rest else []
        self._rest = ""
        return [*events, *self._line("")]

    def _line(self, raw: str) -> list[str]:
        line = raw.removesuffix("\r")
        if not line:
            if not self._data:
                return []
            event = "\n".join(self._data)
            self._data = []
            return [event]
        # Comments, such as keep-alives, and other fields are of no interest.
        if line.startswith("data:"):
            self._data.append(line.removeprefix("data:").removeprefix(" "))
        return []


def _text(value: object) -> str:
    return value if isinstance(value, str) else ""


def _count(value: object) -> int:
    return value if isinstance(value, int) and value > 0 else 0


def _object(value: object) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


class Completion:
    """Puts one streamed answer back together."""

    def __init__(self) -> None:
        self._calls: dict[int, dict[str, str]] = {}
        self._last_index = -1
        self._finish_reason: str | None = None
        self._usage = Usage()
        self._done = False

    def add(self, data: str) -> str:
        """Takes the data of one event and gives the text it adds."""
        if data == "[DONE]":
            self._done = True
            return ""
        try:
            chunk = json.loads(data)
        except ValueError:
            raise bad_response() from None
        if not isinstance(chunk, dict):
            raise bad_response()
        if chunk.get("error"):
            raise AiError("rejected", "The AI provider stopped the answer with an error.")
        # Some providers send usage in a chunk of its own, others on the last chunk with text.
        if usage := _object(chunk.get("usage")):
            self._usage = Usage(_count(usage.get("prompt_tokens")), _count(usage.get("completion_tokens")))
        choices = chunk.get("choices")
        if not isinstance(choices, list) or not choices:
            return ""
        choice = _object(choices[0])
        if isinstance(reason := choice.get("finish_reason"), str):
            self._finish_reason = reason
        delta = _object(choice.get("delta"))
        for piece in delta.get("tool_calls") or []:
            self._add_call(_object(piece))
        return _text(delta.get("content"))

    def _add_call(self, piece: dict[str, Any]) -> None:
        """A call arrives in pieces, joined by index. Without one, a new id starts a new call."""
        call_id = _text(piece.get("id"))
        index = piece.get("index")
        if not isinstance(index, int):
            last = self._calls.get(self._last_index)
            new = call_id and (last is None or call_id != last["id"])
            index = self._last_index + 1 if new else max(self._last_index, 0)
        self._last_index = index
        call = self._calls.setdefault(index, {"id": "", "name": "", "arguments": ""})
        function = _object(piece.get("function"))
        call["id"] = call["id"] or call_id
        call["name"] = call["name"] or _text(function.get("name"))
        call["arguments"] += _text(function.get("arguments"))

    def end(self) -> list[ChatEvent]:
        """The tool calls and the end of the answer. An answer that was cut off is an error."""
        if not self._done and self._finish_reason is None:
            raise bad_response()
        events: list[ChatEvent] = []
        for _, call in sorted(self._calls.items()):
            if not call["name"]:
                raise bad_response()
            # The id links the result of a tool to its call, so every call needs one.
            call_id = call["id"] or f"call_{uuid.uuid4()}"
            events.append(ToolCallEvent(ToolCall(call_id, call["name"], call["arguments"])))
        return [*events, Done(self._finish_reason, self._usage)]
