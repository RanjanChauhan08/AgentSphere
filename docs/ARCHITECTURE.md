# Architecture

```mermaid
flowchart LR
  B[Browser] -->|httpOnly cookie| W[Next.js web + BFF]
  W -->|Bearer JWT| A[API Express]
  X[External client] -->|X-Api-Key scoped| A
  A --> P[(Postgres)]
  A --> R[(Redis: queues, rate limits)]
  A -->|service JWT, internal network| G[Gateway FastAPI]
  G --> M[Mock provider]
  G -.->|fallback chain| O[OpenAI-compatible provider]
  Wk[Worker] --> R
  Wk --> P
```

## Execution data flow
1. `POST /executions` (user or API key) → API loads the agent **inside the caller's org**, checks plan quota, stores an `executions` row (idempotent on `Idempotency-Key`).
2. Engine loop (state is in the DB after every step): build messages (active prompt version + allowed tools + rules) → gateway `/v1/complete` → parse output with a strict schema.
3. `final` → redact → complete. `tool` → allowlist check → input schema check → if consequential, create `approvals` row and stop (`awaiting_approval`) → else run the tool (retrieval is org-filtered) → wrap result in `<data>` → next step.
4. Every model call writes `usage_records` (tokens, cost). Limits are checked before each step.
5. `POST /approvals/:id/decision` atomically claims the approval (pending→approved/rejected), runs the tool exactly once, resumes the loop.

## ER diagram
```mermaid
erDiagram
  organizations ||--o{ users : has
  plans ||--o{ organizations : sets
  organizations ||--o{ agents : owns
  agents ||--|{ prompt_versions : "immutable versions"
  agents }o--o{ tools : "agent_tools allowlist"
  organizations ||--o{ tools : owns
  organizations ||--o{ knowledge_sources : owns
  knowledge_sources ||--o{ chunks : "has"
  agents ||--o{ executions : runs
  executions ||--o{ execution_steps : trace
  executions ||--o| approvals : "may pause on"
  executions ||--o{ usage_records : meters
  organizations ||--o{ api_keys : issues
  organizations ||--o{ secrets : stores
  organizations ||--o{ audit_events : logs
```
Design decisions: tenant isolation is application-level (`org_id` predicate via one helper, plus a CHECK that platform admins have no org); prompt versions are append-only (trigger) so a past execution can always be explained; execution state is persisted so a crash or approval wait never loses progress; the gateway is stateless and only reachable inside the compose network with a short-lived service token.
