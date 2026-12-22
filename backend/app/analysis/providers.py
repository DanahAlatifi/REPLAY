"""AI provider abstraction for the Root Cause & Fix Assistant.

Configured only through environment variables, never hard-coded:

    ANALYSIS_PROVIDER   none (default) | anthropic | openai_compatible
    ANALYSIS_API_KEY    secret key (never returned by the API or written to logs)
    ANALYSIS_MODEL      model id (anthropic default: claude-sonnet-5-5)
    ANALYSIS_BASE_URL   API base URL (required for openai_compatible, e.g. a local Ollama/vLLM server)
    ANALYSIS_TIMEOUT    seconds, default 60

With no provider configured REPLAY runs the clearly labelled limited diagnostic mode.
"""

import os
from dataclasses import dataclass

import httpx


class ProviderError(Exception):
    """The provider could not produce an answer (network, auth, quota, timeout, bad response)."""


@dataclass
class ProviderConfig:
    provider: str
    api_key: str | None
    model: str | None
    base_url: str | None
    timeout: float

    @classmethod
    def from_env(cls) -> "ProviderConfig":
        return cls(
            provider=(os.getenv("ANALYSIS_PROVIDER") or "none").strip().lower(),
            api_key=os.getenv("ANALYSIS_API_KEY") or None,
            model=os.getenv("ANALYSIS_MODEL") or None,
            base_url=(os.getenv("ANALYSIS_BASE_URL") or "").rstrip("/") or None,
            timeout=float(os.getenv("ANALYSIS_TIMEOUT", "60")),
        )


class AnalysisProvider:
    name = "base"

    def __init__(self, cfg: ProviderConfig, transport: httpx.BaseTransport | None = None):
        self.cfg = cfg
        self.model = cfg.model
        self._transport = transport

    def complete(self, system: str, user: str) -> str:  # pragma: no cover - interface
        raise NotImplementedError

    def _post(self, url: str, headers: dict, body: dict) -> dict:
        try:
            with httpx.Client(timeout=self.cfg.timeout, transport=self._transport) as client:
                response = client.post(url, headers=headers, json=body)
        except httpx.TimeoutException as exc:
            raise ProviderError(f"{self.name}: request timed out after {self.cfg.timeout:g}s") from exc
        except httpx.HTTPError as exc:
            raise ProviderError(f"{self.name}: network error ({type(exc).__name__})") from exc
        if response.status_code != 200:
            # Body may echo request details; report the status only.
            raise ProviderError(f"{self.name}: HTTP {response.status_code}")
        try:
            return response.json()
        except ValueError as exc:
            raise ProviderError(f"{self.name}: response was not JSON") from exc


class AnthropicProvider(AnalysisProvider):
    name = "anthropic"

    def __init__(self, cfg, transport=None):
        super().__init__(cfg, transport)
        self.model = cfg.model or "claude-sonnet-5-5"

    def complete(self, system: str, user: str) -> str:
        data = self._post(
            f"{self.cfg.base_url or 'https://api.anthropic.com'}/v1/messages",
            {"x-api-key": self.cfg.api_key or "", "anthropic-version": "2023-06-01", "content-type": "application/json"},
            {"model": self.model, "max_tokens": 4000, "temperature": 0, "system": system,
             "messages": [{"role": "user", "content": user}]},
        )
        try:
            return "".join(block.get("text", "") for block in data["content"] if block.get("type") == "text")
        except (KeyError, TypeError) as exc:
            raise ProviderError("anthropic: unexpected response shape") from exc


class OpenAICompatibleProvider(AnalysisProvider):
    name = "openai_compatible"

    def complete(self, system: str, user: str) -> str:
        headers = {"content-type": "application/json"}
        if self.cfg.api_key:
            headers["authorization"] = f"Bearer {self.cfg.api_key}"
        data = self._post(
            f"{self.cfg.base_url}/chat/completions",
            headers,
            {"model": self.model, "temperature": 0,
             "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]},
        )
        try:
            return data["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise ProviderError("openai_compatible: unexpected response shape") from exc


def build_provider(cfg: ProviderConfig, transport: httpx.BaseTransport | None = None) -> AnalysisProvider | None:
    """Return a provider, or None when AI analysis is not (correctly) configured."""
    if cfg.provider == "anthropic" and cfg.api_key:
        return AnthropicProvider(cfg, transport)
    if cfg.provider == "openai_compatible" and cfg.base_url and cfg.model:
        return OpenAICompatibleProvider(cfg, transport)
    return None


def describe(cfg: ProviderConfig) -> dict:
    """Public, secret-free description of the configuration."""
    provider = build_provider(cfg)
    problem = None
    if cfg.provider not in ("none", "anthropic", "openai_compatible"):
        problem = f"Unknown ANALYSIS_PROVIDER '{cfg.provider}'"
    elif cfg.provider == "anthropic" and not cfg.api_key:
        problem = "ANALYSIS_API_KEY is not set"
    elif cfg.provider == "openai_compatible" and not (cfg.base_url and cfg.model):
        problem = "ANALYSIS_BASE_URL and ANALYSIS_MODEL are required"
    return {
        "mode": "ai" if provider else "rules",
        "configured": provider is not None,
        "provider": provider.name if provider else None,
        "model": provider.model if provider else None,
        "requested_provider": cfg.provider,
        "problem": problem,
    }
