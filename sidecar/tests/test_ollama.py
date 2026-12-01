"""Ollama adapter against a mock transport speaking Ollama's native API (no Ollama needed)."""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest

from verdandi_ai.ai_types import ChatMessage, GenerateRequest, Profile, ProviderError, ToolSpec
from verdandi_ai.providers.ollama import MIN_CONTEXT, OllamaProvider, context_size, to_ollama

PROFILE = Profile("ollama", "ollama", "qwen3:8b", {})
REQUEST = GenerateRequest(system="Be terse.", messages=(ChatMessage("user", "Hello"),), max_tokens=64)


def ndjson(*chunks: dict[str, Any]) -> str:
    return "".join(json.dumps(chunk) + "\n" for chunk in chunks)


class FakeOllama:
    def __init__(self, chat: httpx.Response | None = None, context_length: int = 40960, up: bool = True) -> None:
        self.chat = chat or httpx.Response(200, text=ndjson(
            {"message": {"role": "assistant", "content": "Hi"}, "done": False},
            {"message": {"role": "assistant", "content": " there."}, "done": False},
            {"message": {"role": "assistant", "content": ""}, "done": True, "done_reason": "stop", "prompt_eval_count": 12, "eval_count": 3},
        ))
        self.context_length = context_length
        self.up = up
        self.bodies: list[dict[str, Any]] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if not self.up:
            raise httpx.ConnectError("refused", request=request)
        if request.url.path == "/api/version":
            return httpx.Response(200, json={"version": "0.40.16"})
        if request.url.path == "/api/show":
            return httpx.Response(200, json={"model_info": {"qwen3.context_length": self.context_length}})
        if request.url.path == "/api/chat":
            self.bodies.append(json.loads(request.content))
            return self.chat
        return httpx.Response(404)


def provider(fake: FakeOllama) -> OllamaProvider:
    return OllamaProvider({"VERDANDI_OLLAMA_URL": "http://ollama.test"}, transport=httpx.MockTransport(fake))


def test_streams_text_and_usage_through_the_native_chat_api() -> None:
    fake = FakeOllama()
    events = list(provider(fake).stream(REQUEST, PROFILE))
    assert [event["text"] for event in events if event["type"] == "text"] == ["Hi", " there."]
    assert {"type": "usage", "input_tokens": 12, "output_tokens": 3} in events
    assert events[-1] == {"type": "done", "stop_reason": "stop"}
    body = fake.bodies[0]
    assert body["messages"][0] == {"role": "system", "content": "Be terse."}
    assert body["options"]["num_predict"] == 64
    assert body["options"]["num_ctx"] == MIN_CONTEXT
    assert body["think"] is False


def test_sizes_the_context_window_to_the_prompt_within_the_models_limit() -> None:
    assert context_size(100, 64, 40960) == 8192
    assert context_size(10_000, 8192, 40960) == 16384
    assert context_size(100_000, 8192, 40960) == 40960
    assert context_size(100_000, 8192, None) == 131072
    fake = FakeOllama(context_length=32768)
    long = GenerateRequest(system="", messages=(ChatMessage("user", "word " * 20_000),), max_tokens=1000)
    list(provider(fake).stream(long, PROFILE))
    assert fake.bodies[0]["options"]["num_ctx"] == 32768


def test_a_profile_can_fix_the_context_and_turn_thinking_on() -> None:
    fake = FakeOllama()
    list(provider(fake).stream(REQUEST, Profile("o", "ollama", "qwen3:8b", {"num_ctx": 4096, "think": True})))
    assert fake.bodies[0]["options"]["num_ctx"] == 4096
    assert fake.bodies[0]["think"] is True


def test_reports_tool_calls_and_sends_results_back_named() -> None:
    fake = FakeOllama(chat=httpx.Response(200, text=ndjson(
        {"message": {"role": "assistant", "content": "", "tool_calls": [{"function": {"name": "read_file", "arguments": {"path": "a.md"}}}]}, "done": False},
        {"message": {"role": "assistant", "content": ""}, "done": True, "done_reason": "stop"},
    )))
    tools = (ToolSpec("read_file", "Read a file", {"type": "object"}),)
    events = list(provider(fake).stream(GenerateRequest(system="", messages=REQUEST.messages, tools=tools), PROFILE))
    assert {"type": "tool_call", "id": "call_0", "name": "read_file", "input": {"path": "a.md"}} in events
    assert events[-1] == {"type": "done", "stop_reason": "tool_use"}
    assert fake.bodies[0]["tools"][0]["function"]["name"] == "read_file"

    history = (
        ChatMessage("user", "Read a.md"),
        ChatMessage("assistant", ({"type": "text", "text": "Reading."}, {"type": "tool_call", "id": "call_0", "name": "read_file", "input": {"path": "a.md"}})),
        ChatMessage("user", ({"type": "tool_result", "tool_call_id": "call_0", "content": "# A"},)),
    )
    assert to_ollama(history)[1:] == [
        {"role": "assistant", "content": "Reading.", "tool_calls": [{"function": {"name": "read_file", "arguments": {"path": "a.md"}}}]},
        {"role": "tool", "content": "# A", "tool_name": "read_file"},
    ]


def test_a_missing_model_or_server_lets_routing_move_on() -> None:
    missing = FakeOllama(chat=httpx.Response(404, json={"error": "model 'qwen3:8b' not found"}))
    with pytest.raises(ProviderError) as error:
        list(provider(missing).stream(REQUEST, PROFILE))
    assert error.value.kind == "unavailable"
    assert "isn't downloaded" in error.value.message

    down = provider(FakeOllama(up=False))
    assert not down.health().configured
    with pytest.raises(ProviderError) as error:
        list(down.stream(REQUEST, PROFILE))
    assert error.value.kind == "unavailable"

    with pytest.raises(ProviderError) as error:
        list(provider(FakeOllama()).stream(REQUEST, Profile("o", "ollama", "", {})))
    assert error.value.kind == "unavailable"


def test_an_error_mid_stream_is_reported() -> None:
    fake = FakeOllama(chat=httpx.Response(200, text=ndjson({"error": "out of memory"})))
    with pytest.raises(ProviderError, match="out of memory"):
        list(provider(fake).stream(REQUEST, PROFILE))
