# Deployment notes, backup/restore, incident drills and RCA

## Deployment (A14: local only)
Run with `docker compose up -d --build` (see README). No hosted deployment was made on purpose, so there is no live URL, domain or HTTPS evidence. To deploy later: build the three images, provide Postgres + Redis, set `JWT_ACCESS_SECRET`, `SERVICE_TOKEN_SECRET`, `SECRETS_KEY` (all ≥32 random chars), `MFA_DEV_ECHO=false`, `FAULT_INJECTION=false`, `SHOW_DEMO_ACCOUNTS=false`, put HTTPS in front of `web` and keep `gateway` private. Rollback = redeploy the previous image tag; migrations are forward-only and additive.

## Backup and restore
```
docker compose exec db pg_dump -U agentsphere agentsphere > backup.sql
docker compose exec -T db psql -U agentsphere agentsphere < backup.sql     # restore into an empty database
```
`SECRETS_KEY` must be backed up separately; without it stored secrets cannot be decrypted.

## Incident drills (A15)
Each drill can be reproduced locally; the test or marker that proves the control is named.

### 1. Token-cost spike
*Symptom:* one tenant's tokens/cost jump on the Usage page. *Detect:* `/usage` by agent, `/billing` overage, `executions` ordered by `tokens_used`. *Reproduce:* `[loop]` against an agent with high limits. *Root cause (typical):* an agent with `max_steps` 12 and a large `max_cost_cents` looping on a tool, or a prompt change that makes answers long. *Controls:* per-run cost cap, plan quota stops all runs at 100%, estimated invoice shows overage. *Prevention:* default caps are small (6 steps, 50¢); alert at 80% quota; review prompt changes with an eval. Test: "cost limit", "quota".

### 2. Runaway agent loop
*Symptom:* an execution stays `executing` with many identical tool steps. *Reproduce:* `[loop] go`. *Root cause:* the model never emits `final`. *Controls:* step limit fails the run with "Step limit reached", timeout, cancel button, scheduled `expire-stuck-executions` job. *Prevention:* keep `max_steps` low; detect repeated identical tool calls (next step). Test: "runaway loop".

### 3. Provider outage
*Symptom:* executions fail with "model provider unavailable". *Reproduce:* agent model `fail-primary` (falls back, succeeds) and `fail-all` (fails safely). *Root cause:* upstream 5xx/timeouts. *Controls:* one retry, fallback to the next provider, safe generic error stored on the run, partial usage still recorded, `/health/providers`. *Prevention:* configure a second real provider; alert on `gateway_calls_total{outcome="error"}`. Test: "provider outage".

### 4. Cross-tenant retrieval
*Symptom (hypothetical):* an answer cites another organization's document. *Reproduce:* ask Acme's agent about Globex's "Aurora-7"; the result must be empty. *Root cause class:* a query missing the `org_id` predicate, or trusting an org id from the request. *Controls:* single `tenant()` helper, org from session only, search joins chunks by `org_id`, foreign ids return 404, test seeded with a confidential Globex document. *Prevention:* keep the isolation tests in CI; add Postgres row-level security; review every new query for the predicate. Test: "never returns another tenant's knowledge".

### 5. Incorrect tool execution
*Symptom:* an email/ticket was sent that nobody intended. *Reproduce:* `[send]`; `[unauthorized]`. *Root cause class:* a consequential tool allowlisted without approval, or the model emitting a tool outside its allowlist or with bad input. *Controls:* allowlist, input schema check, human approval with atomic single-run claim, reject path, full trace and audit of the decision. *Prevention:* mark every side-effecting tool `consequential`; approval shows the exact input; eval case per incident. Tests: "unauthorized tool", "schema", "human approval".

## Known limitations
See README.
