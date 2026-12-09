"""Document pipeline (A05): validate -> extract text -> chunk -> embed. Deterministic: the same file always
produces the same chunks and hash, so re-indexing is repeatable and diffable."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import re

from .embed import embed
from .errors import ApiError

ALLOWED = {"text/plain", "text/markdown", "text/csv", "application/json"}
MAX_BYTES = 200_000
MAX_CHUNK = 700


def validate(mime: str, content: str) -> None:
    if mime not in ALLOWED:
        raise ApiError(422, "UNSUPPORTED_TYPE", f"Unsupported file type {mime}.")
    if "\x00" in content:
        raise ApiError(422, "BINARY_CONTENT", "The file looks binary, not text.")
    if len(content.encode()) > MAX_BYTES:
        raise ApiError(422, "TOO_LARGE", "The file is too large.")
    if not content.strip():
        raise ApiError(422, "EMPTY", "The file is empty.")


def extract(mime: str, content: str) -> str:
    if mime == "text/markdown":
        content = re.sub(r"```.*?```", " ", content, flags=re.S)
        content = re.sub(r"[#>*_`]+", "", content)
    elif mime == "text/csv":
        rows = list(csv.DictReader(io.StringIO(content)))
        content = "\n".join("; ".join(f"{k}: {v}" for k, v in r.items() if v) for r in rows)
    elif mime == "application/json":
        try:
            data = json.loads(content)
        except ValueError as exc:
            raise ApiError(422, "INVALID_JSON", "The JSON file could not be parsed.") from exc
        items = data if isinstance(data, list) else [data]
        content = "\n".join("; ".join(f"{k}: {v}" for k, v in sorted(i.items())) if isinstance(i, dict) else str(i) for i in items)
    return re.sub(r"[ \t]+", " ", content).strip()


def chunk(text: str) -> list[str]:
    out, cur = [], ""
    for line in (ln for ln in text.splitlines() if ln.strip()):
        while len(line) > MAX_CHUNK:  # very long lines are cut on a space
            cut = line.rfind(" ", 0, MAX_CHUNK) or MAX_CHUNK
            out.append((cur + "\n" + line[:cut]).strip() if cur else line[:cut])
            cur, line = "", line[cut:].strip()
        if cur and len(cur) + len(line) + 1 > MAX_CHUNK:
            out.append(cur)
            cur = ""
        cur = f"{cur}\n{line}".strip() if cur else line
    if cur:
        out.append(cur)
    return out


def ingest(name: str, mime: str, content: str) -> dict:
    validate(mime, content)
    chunks = chunk(extract(mime, content))
    return {
        "contentHash": hashlib.sha256(content.encode()).hexdigest(),
        "chunks": [{"ord": i, "text": t, "embedding": embed(f"{name}\n{t}")} for i, t in enumerate(chunks)],
    }
