"""Ollama adapter: local models served by Ollama (https://ollama.com), over its native API.

Ollama downloads, stores, quantizes and loads models itself, on NVIDIA, AMD, Apple
Silicon or the CPU; the app manages them through Ollama's API (app/src/main/ollama.ts).
This adapter only chats.

It uses the native /api/chat rather than Ollama's OpenAI-style endpoint so it can set
the context window: Ollama's default is small and it silently drops the start of a
longer prompt, which would lose most of a document sent for analysis. The window is
sized to the request in powers of two (so the model is not reloaded for every small
change in length), capped at what the model supports.
"""

from __future__ import annotations

import json
import math
import time
from collections.abc import Iterator, Mapping
from typing import Any

import httpx

from ..ai_types import (
    ChatMessage,
    GenerateRequest,
    Profile,
    ProviderError,
    ProviderHealth,
    StreamEvent,
    blocks_of,
    done_event,
    text_event,
    tool_call_event,
    usage_event,
)

DEFAULT_URL = "http://127.0.0.1:11434"
HEALTH_CACHE_SECONDS = 5.0
MIN_CONTEXT = 8192
# Room left for the reply when sizing the window; longer replies still run, as far as the window allows.
REPLY_ROOM = 4096
# A rough count for sizing the window: English prose averages about four characters a token.
CHARS_PER_TOKEN = 3.5


def estimate_tokens(text: str) -> int:
    return math.ceil(len(text) / CHARS_PER_TOKEN)


def context_size(prompt_tokens: int, max_tokens: int, model_limit: int | None) -> int:
    """The smallest power of two (at least MIN_CONTEXT) that holds the prompt and room for a reply."""
    needed = prompt_tokens + min(max_tokens, REPLY_ROOM)
    size = max(MIN_CONTEXT, 1 << max(0, needed - 1).bit_length())
    return min(size, model_limit) if model_limit else size


def to_ollama(messages: tuple[ChatMessage, ...]) -> list[dict[str, Any]]:
    """Neutral messages in Ollama's form: tool calls ride on the assistant message, and
    each result is a "tool" message naming the tool it answers."""
    names: dict[str, str] = {}
    out: list[dict[str, Any]] = []
    for message in messages:
        if isinstance(message.content, str):
            out.append({"role": message.role, "content": message.content})
            continue
        blocks = blocks_of(message)
        text = "".join(str(block.get("text", "")) for block in blocks if block.get("type") == "text")
        if message.role == "assistant":
            calls = []
            for block in blocks:
                if block.get("type") == "tool_call":
                    names[block["id"]] = block["name"]
                    calls.append({"function": {"name": block["name"], "arguments": block.get("input") or {}}})
            entry: dict[str, Any] = {"role": "assistant", "content": text}
            if calls:
                entry["tool_calls"] = calls
            out.append(entry)
            continue
        for block in blocks:
            if block.get("type") == "tool_result":
                result: dict[str, Any] = {"role": "tool", "content": str(block.get("content", ""))}
                name = names.get(block.get("tool_call_id", ""))
                if name:
                    result["tool_name"] = name
                out.append(result)
        if text:
            out.append({"role": "user", "content": text})
    return out


class OllamaProvider:
    id = "ollama"
    label = "Ollama"
    kind = "local"
    supports_tools = True

    def __init__(self, env: Mapping[str, str], transport: httpx.BaseTransport | None = None) -> None:
        self._url = (env.get("VERDANDI_OLLAMA_URL") or DEFAULT_URL).rstrip("/")
        self._transport = transport
        self._health: tuple[float, ProviderHealth] | None = None
        self._limits: dict[str, int | None] = {}

    def _client(self, read_timeout: float | None) -> httpx.Client:
        return httpx.Client(base_url=self._url, transport=self._transport, timeout=httpx.Timeout(10.0, read=read_timeout))

    def health(self) -> ProviderHealth:
        now = time.monotonic()
        if self._health and now - self._health[0] < HEALTH_CACHE_SECONDS:
            return self._health[1]
        try:
            with self._client(2.0) as client:
                client.get("/api/version").raise_for_status()
            health = ProviderHealth(True)
        except httpx.HTTPError:
            health = ProviderHealth(False, f"Ollama is not running at {self._url}")
        self._health = (now, health)
        return health

    def _model_limit(self, client: httpx.Client, model: str) -> int | None:
        """The model's own maximum context, from /api/show; None if Ollama doesn't say."""
        if model not in self._limits:
            limit = None
            try:
                response = client.post("/api/show", json={"model": model})
                if response.status_code == 200:
                    info = response.json().get("model_info") or {}
                    limit = next((int(value) for key, value in info.items() if key.endswith(".context_length")), None)
            except (httpx.HTTPError, ValueError):
                pass
            self._limits[model] = limit
        return self._limits[model]

    def stream(self, request: GenerateRequest, profile: Profile) -> Iterator[StreamEvent]:
        if not profile.model:
            # "unavailable" so routing moves on to the next model instead of ending the run.
            raise ProviderError("unavailable", f"Profile “{profile.id}” has no Ollama model chosen (AI settings → Local models).")
        health = self.health()
        if not health.configured:
            raise ProviderError("unavailable", f"{health.detail}.")

        messages = ([{"role": "system", "content": request.system}] if request.system else []) + to_ollama(request.messages)
        prompt_text = request.system + "".join(json.dumps(message.get("content", "")) for message in messages)
        options: dict[str, Any] = {"num_predict": request.max_tokens}
        if request.temperature is not None:
            options["temperature"] = request.temperature
        body: dict[str, Any] = {"model": profile.model, "messages": messages, "stream": True, "options": options}
        if request.tools:
            body["tools"] = [
                {"type": "function", "function": {"name": tool.name, "description": tool.description, "parameters": tool.input_schema}}
                for tool in request.tools
            ]
        # Thinking models (Qwen 3, DeepSeek R1...) think unless asked not to; a profile can turn it on.
        body["think"] = bool(profile.params.get("think"))

        calls: list[dict[str, Any]] = []
        usage: tuple[int | None, int | None] = (None, None)
        stop_reason: str | None = None
        # Loading a large model can take minutes before the first word.
        with self._client(600.0) as client:
            configured = profile.params.get("num_ctx")
            options["num_ctx"] = int(configured) if configured else context_size(
                estimate_tokens(prompt_text), request.max_tokens, self._model_limit(client, profile.model))
            try:
                with client.stream("POST", "/api/chat", json=body) as response:
                    if response.status_code != 200:
                        raise self._error(response.status_code, response.read().decode("utf-8", "replace"), profile.model)
                    for line in response.iter_lines():
                        if not line.strip():
                            continue
                        chunk = json.loads(line)
                        if chunk.get("error"):
                            raise ProviderError("unavailable", f"Ollama: {chunk['error']}")
                        message = chunk.get("message") or {}
                        if message.get("content"):
                            yield text_event(message["content"])
                        calls += message.get("tool_calls") or []
                        if chunk.get("done"):
                            stop_reason = chunk.get("done_reason")
                            usage = (chunk.get("prompt_eval_count"), chunk.get("eval_count"))
            except httpx.HTTPError as error:
                raise ProviderError("unavailable", f"Lost Ollama at {self._url}: {error}") from error

        for index, call in enumerate(calls):
            function = call.get("function") or {}
            arguments = function.get("arguments")
            if isinstance(arguments, str):  # some models' templates hand back a JSON string
                try:
                    arguments = json.loads(arguments)
                except json.JSONDecodeError:
                    yield tool_call_event(call.get("id") or f"call_{index}", function.get("name", ""), {}, arguments)
                    continue
            yield tool_call_event(call.get("id") or f"call_{index}", function.get("name", ""), arguments if isinstance(arguments, dict) else {})
        yield usage_event(*usage)
        yield done_event("tool_use" if calls else ("max_tokens" if stop_reason == "length" else stop_reason))

    @staticmethod
    def _error(status: int, text: str, model: str) -> ProviderError:
        try:
            detail = str(json.loads(text).get("error") or text)
        except (json.JSONDecodeError, AttributeError):
            detail = text
        if status == 404:
            return ProviderError("unavailable", f"{model} isn't downloaded in Ollama. Download it in AI settings → Local models.")
        if status == 400 and "does not support tools" in detail:
            return ProviderError("unavailable", f"{model} can't use tools, so it can't run the agent.")
        return ProviderError("bad_request" if status == 400 else "unavailable", f"Ollama: {detail}")
