"""AgentSphere model gateway + document pipeline (FastAPI). Stateless: owns no business data.
- POST /v1/complete          provider abstraction with timeout, retry, fallback and usage measurement
- POST /v1/complete/stream   same, streamed as server-sent events
- POST /v1/ingest, /v1/embed document pipeline and embeddings
- GET  /health/providers     which providers are configured / reachable"""

import json
import time
from collections import OrderedDict
from contextlib import asynccontextmanager
from typing import Annotated, Literal

from fastapi import Depends, FastAPI
from fastapi.responses import StreamingResponse
from prometheus_client import Counter
from pydantic import BaseModel, ConfigDict, Field

from .auth import require_service_token
from .config import get_settings
from .embed import embed
from .errors import ApiError
from .logging import configure
from .pipeline import ingest
from .providers import Result, chain
from .web import install

CALLS = Counter("gateway_calls_total", "Completions by provider and outcome", ["provider", "outcome"])
TOKENS = Counter("gateway_tokens_total", "Tokens by direction", ["direction"])
logger = configure("INFO")
state = {"ready": False}
CACHE: OrderedDict[str, dict] = OrderedDict()  # requestId -> response, so a retried request is not run (or billed) twice


@asynccontextmanager
async def lifespan(_: FastAPI):
    get_settings()
    state["ready"] = True
    yield
    state["ready"] = False


app = FastAPI(title="AgentSphere Gateway", version="1.0.0", lifespan=lifespan)
install(app, logger, state)
Caller = Annotated[str, Depends(require_service_token)]


class M(BaseModel):
    model_config = ConfigDict(extra="ignore")


class Msg(M):
    role: Literal["system", "user", "assistant", "tool"]
    content: str = Field(max_length=60_000)


class CompleteIn(M):
    requestId: str = Field(min_length=3, max_length=100)
    messages: list[Msg] = Field(min_length=1, max_length=60)
    model: str = Field(default="mock-1", max_length=60)


def _run(body: CompleteIn) -> dict:
    if body.requestId in CACHE:
        return CACHE[body.requestId]
    settings = get_settings()
    msgs = [m.model_dump() for m in body.messages]
    last: ApiError | None = None
    for i, provider in enumerate(chain(settings, body.model)):
        try:
            r: Result = provider.complete(msgs, body.model)
        except ApiError as exc:
            CALLS.labels(provider.name, "error").inc()
            last = exc
            continue
        CALLS.labels(r.provider, "ok").inc()
        TOKENS.labels("input").inc(r.prompt_tokens)
        TOKENS.labels("output").inc(r.completion_tokens)
        out = {"text": r.text, "provider": r.provider, "model": r.model, "promptTokens": r.prompt_tokens, "completionTokens": r.completion_tokens, "fellBack": i > 0}
        CACHE[body.requestId] = out
        if len(CACHE) > 1000:
            CACHE.popitem(last=False)
        return out
    raise last or ApiError(503, "PROVIDER_DOWN", "No provider available.")


@app.post("/v1/complete")
def complete(body: CompleteIn, _: Caller):
    return _run(body)


@app.post("/v1/complete/stream")
def complete_stream(body: CompleteIn, _: Caller):
    out = _run(body)

    def events():
        for word in out["text"].split(" "):
            yield f"event: token\ndata: {json.dumps({'text': word + ' '})}\n\n"
            time.sleep(0.005)
        yield f"event: done\ndata: {json.dumps({k: v for k, v in out.items() if k != 'text'})}\n\n"

    return StreamingResponse(events(), media_type="text/event-stream")


class IngestIn(M):
    name: str = Field(min_length=1, max_length=200)
    mimeType: str
    content: str


@app.post("/v1/ingest")
def do_ingest(body: IngestIn, _: Caller):
    return ingest(body.name, body.mimeType, body.content)


class EmbedIn(M):
    text: str = Field(min_length=1, max_length=4000)


@app.post("/v1/embed")
def do_embed(body: EmbedIn, _: Caller):
    return {"embedding": embed(body.text)}


@app.get("/health/providers")
def providers():
    s = get_settings()
    return {"primary": s.provider, "model": s.model, "fallback": "mock", "configured": s.provider == "mock" or bool(s.api_key)}
