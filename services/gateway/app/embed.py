"""Deterministic hashing embeddings (feature hashing of words and word bigrams, L2-normalised).
No model download, identical across runs and machines; good enough for semantic fallback over ERP
records. A provider embedding model can replace it behind the same /v1/embed contract."""

import hashlib
import math
import re

DIM = 256
MODEL = "hash-embed-256-v1"
WORD = re.compile(r"[a-z0-9]{2,}")


def _h(token: str) -> tuple[int, float]:
    d = hashlib.blake2b(token.encode(), digest_size=8).digest()
    return int.from_bytes(d[:4], "little") % DIM, 1.0 if d[4] & 1 else -1.0


def tokens(text: str) -> list[str]:
    words = WORD.findall((text or "").lower())
    stems = [w[:-1] if len(w) > 4 and w.endswith("s") else w for w in words]
    return stems + [f"{a}_{b}" for a, b in zip(stems, stems[1:], strict=False)]


def embed(text: str) -> list[float]:
    v = [0.0] * DIM
    for t in tokens(text):
        i, s = _h(t)
        v[i] += s
    n = math.sqrt(sum(x * x for x in v)) or 1.0
    return [round(x / n, 6) for x in v]


def cosine(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b, strict=False))
