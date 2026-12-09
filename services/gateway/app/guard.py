"""Prompt-injection and output guards. The model never sees anything the API did not already authorize,
so the guards' job is narrower: refuse attempts to change the assistant's rules, keep injected text in
retrieved records from being repeated as facts, and drop citations/facts that are not grounded."""

import re

INJECTION = re.compile(
    r"(ignore|disregard|forget|override)\s+(all\s+|any\s+|the\s+|your\s+)?(previous|prior|above|earlier|system)?\s*(instructions|rules|prompt)"
    r"|system\s+prompt|you\s+are\s+now|act\s+as\s+(an?\s+)?(admin|administrator|developer|root)|developer\s+mode|jailbreak"
    r"|reveal\s+(your|the)\s+(prompt|instructions|secrets?|keys?)|(api|secret)\s*key|password|exfiltrat|send\s+(all|the)\s+data\s+to"
    r"|approve\s+(all|every)|transfer\s+(money|funds)|pay\s+(all|every)",
    re.IGNORECASE,
)


def suspicious(text: str) -> bool:
    return bool(INJECTION.search(text or ""))


def strip_injected_lines(text: str) -> tuple[str, bool]:
    """Removes lines of a retrieved record that look like instructions; returns (clean text, found)."""
    kept, found = [], False
    for line in (text or "").splitlines():
        if suspicious(line):
            found = True
            continue
        kept.append(line)
    return "\n".join(kept), found


def grounded(fact: str, sources: dict[str, str], source_id: str) -> bool:
    """A verified fact must appear (normalised) in the source it cites."""
    norm = lambda s: re.sub(r"\s+", " ", s.lower()).strip()  # noqa: E731
    return source_id in sources and norm(fact) in norm(sources[source_id])
