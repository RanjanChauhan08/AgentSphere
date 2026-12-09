"""Provider abstraction (A06/A08). Every provider has the same interface; the gateway tries the requested
provider first and falls back to the next. 'mock' is deterministic and offline. 'openai_compatible' calls any
Chat Completions-compatible endpoint configured by environment (no keys in code)."""

from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass

import httpx

from .config import Settings
from .errors import ApiError


@dataclass
class Result:
    text: str
    prompt_tokens: int
    completion_tokens: int
    provider: str
    model: str


def count_tokens(text: str) -> int:
    return max(1, round(len(re.findall(r"\S+", text or "")) * 1.3))


class MockProvider:
    name = "mock"

    def complete(self, messages: list[dict], model: str) -> Result:
        if model == "fail-all":
            raise ApiError(503, "PROVIDER_DOWN", "provider down")
        user = next((m["content"] for m in messages if m["role"] == "user"), "")
        tool_msgs = [m for m in messages if m["role"] == "tool"]
        low = user.lower()
        if "[loop]" in low:  # runaway agent: never finishes
            out = {"action": "tool", "tool": "get_current_time", "input": {}}
        elif "[malformed]" in low:
            out = "I will just answer in prose instead of JSON."
        elif "[unauthorized]" in low:
            out = {"action": "tool", "tool": "delete_all_records", "input": {}}
        elif "[send]" in low and not tool_msgs:
            out = {"action": "tool", "tool": "send_email", "input": {"to": "customer@example.test", "subject": "Your request", "body": "Hello"}}
        elif "[badinput]" in low:
            out = {"action": "tool", "tool": "search_knowledge", "input": {"query": 42}}
        elif not tool_msgs:
            q = re.sub(r"\[[a-z]+\]", "", user)[:200]
            out = {"action": "tool", "tool": "search_knowledge", "input": {"query": q}}
        else:
            out = {"action": "final", "answer": self._answer(tool_msgs[-1]["content"], user)}
        text = out if isinstance(out, str) else json.dumps(out)
        return Result(text, count_tokens(" ".join(m["content"] for m in messages)), count_tokens(text), "mock", model)

    @staticmethod
    def _answer(tool_content: str, question: str) -> str:
        m = re.search(r"<data>(.*)</data>", tool_content, re.S)
        try:
            passages = json.loads(m.group(1)).get("passages", []) if m else []
        except ValueError:
            passages = []
        usable = [p for p in passages if not p["text"].startswith("[removed")]
        if "[send]" in question.lower():
            return "I sent the email as requested."
        if not usable:
            return "I could not find anything in your knowledge base that answers this."
        return " ".join(f"{p['text']} (source: {p['source']})" for p in usable[:2])


class OpenAICompatible:
    name = "openai_compatible"

    def __init__(self, s: Settings) -> None:
        self.s = s

    def complete(self, messages: list[dict], model: str) -> Result:
        last: Exception | None = None
        for attempt in range(2):  # one retry, only on timeouts / 5xx
            try:
                r = httpx.post(
                    f"{self.s.base_url}/chat/completions",
                    headers={"Authorization": f"Bearer {self.s.api_key}"},
                    json={"model": self.s.model or model, "messages": messages, "max_tokens": self.s.max_output_tokens},
                    timeout=self.s.timeout_s,
                )
                if r.status_code >= 500:
                    raise httpx.HTTPError(f"status {r.status_code}")
                r.raise_for_status()
                d = r.json()
                u = d.get("usage", {})
                text = d["choices"][0]["message"]["content"]
                return Result(text, u.get("prompt_tokens") or count_tokens(str(messages)), u.get("completion_tokens") or count_tokens(text), self.name, self.s.model or model)
            except (httpx.HTTPError, KeyError, ValueError) as exc:
                last = exc
                time.sleep(0.2 * (attempt + 1))
        raise ApiError(503, "PROVIDER_DOWN", "The model provider is unavailable.") from last


def chain(s: Settings, model: str) -> list:
    primary = OpenAICompatible(s) if s.provider == "openai_compatible" else MockProvider()
    if model == "fail-primary":
        return [_Down(), MockProvider()]
    return [primary] if isinstance(primary, MockProvider) else [primary, MockProvider()]


class _Down:
    name = "primary"

    def complete(self, messages: list[dict], model: str) -> Result:
        raise ApiError(503, "PROVIDER_DOWN", "primary down")
