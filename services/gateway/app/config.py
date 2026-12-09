"""Settings read once at startup. A missing or weak secret stops the service from starting.
No model credentials are hard-coded: an external provider is configured only through the environment."""

import os
from dataclasses import dataclass
from functools import lru_cache


def _secret(name: str, required: bool = True) -> str:
    value = os.environ.get(name, "")
    if not value and os.environ.get(f"{name}_FILE"):  # Docker secret injection
        with open(os.environ[f"{name}_FILE"], encoding="utf-8") as fh:
            value = fh.read().strip()
    if required and len(value) < 32:
        raise RuntimeError(f"{name} must be set and at least 32 characters long")
    return value


@dataclass(frozen=True)
class Settings:
    service_token_secret: str
    provider: str  # "mock" (deterministic, offline) or "openai_compatible"
    model: str
    base_url: str
    api_key: str
    timeout_s: float
    max_output_tokens: int
    input_price_per_1k_micros: int  # cost accounting (micro-currency units per 1000 tokens)
    output_price_per_1k_micros: int
    log_level: str = "INFO"


@lru_cache
def get_settings() -> Settings:
    provider = os.environ.get("AI_PROVIDER", "mock")
    if provider not in ("mock", "openai_compatible"):
        raise RuntimeError("AI_PROVIDER must be mock or openai_compatible")
    api_key = _secret("AI_API_KEY", required=False)
    if provider == "openai_compatible" and (not api_key or not os.environ.get("AI_BASE_URL")):
        raise RuntimeError("AI_BASE_URL and AI_API_KEY (or AI_API_KEY_FILE) are required for openai_compatible")
    return Settings(
        service_token_secret=_secret("SERVICE_TOKEN_SECRET"),
        provider=provider,
        model=os.environ.get("AI_MODEL", "mock-1" if provider == "mock" else ""),
        base_url=os.environ.get("AI_BASE_URL", "").rstrip("/"),
        api_key=api_key,
        timeout_s=float(os.environ.get("AI_TIMEOUT_S", "15")),
        max_output_tokens=int(os.environ.get("AI_MAX_OUTPUT_TOKENS", "600")),
        input_price_per_1k_micros=int(os.environ.get("AI_INPUT_PRICE_PER_1K_MICROS", "0")),
        output_price_per_1k_micros=int(os.environ.get("AI_OUTPUT_PRICE_PER_1K_MICROS", "0")),
        log_level=os.environ.get("LOG_LEVEL", "INFO").upper(),
    )
