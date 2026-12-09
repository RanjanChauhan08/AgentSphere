# Security and threat model

| Threat | Control | Evidence (test) |
|---|---|---|
| Cross-tenant data access | `org_id` taken from the session, never the request; every query filtered; foreign ids → 404; platform admin has no org and cannot read tenant data | "never returns another tenant's knowledge", "hides other tenants' records", "tool cannot be allowlisted across tenants", "enforces roles" |
| Prompt injection via documents | Instruction-like lines removed at retrieval, rest wrapped in `<data>` and labelled untrusted in the system rules | "removes instruction-like passages" |
| Model calls an unapproved tool | Allowlist check before execution; blocked step recorded; run fails | "unauthorized tool" |
| Model returns garbage / bad tool input | Strict zod union parse; tool input validated against its JSON schema | "malformed model output", "violates the tool schema" |
| Harmful side effects | Consequential tools need approval from owner/operator; atomic claim so it runs once; reject never runs | "human approval" tests |
| Runaway cost / loops | max_steps, max_cost, timeout, plan quota, cancel; limits checked before each model call | "runaway loop", "cost limit", "quota" |
| Secret leakage | AES-256-GCM at rest (key from env), write-only API, redaction of secret values and key-like strings from outputs; API keys stored as hashes, shown once | "secrets are encrypted", "scoped API keys" |
| Stolen/overbroad API key | Scopes (`executions:run`, `executions:read`), pinned to one org, revocable | API key test |
| Privileged account takeover | MFA mandatory for org_owner and platform_admin (DB CHECK), login rate limits, refresh rotation | inherited auth suite |
| Replay / double submit | `Idempotency-Key` unique per org | idempotency test |
| Provider outage | Fallback chain, then safe failure with a generic message (no stack traces) | outage test |

Not covered: row-level security in Postgres (isolation is in the application layer; RLS is the next hardening step), secret injection into tools, rate limiting per tenant on executions, dependency scanning in CI.
