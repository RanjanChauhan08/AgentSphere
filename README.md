# AgentSphere: multi-tenant AI agent, knowledge and workflow platform

Project 09 of the assessment pack. Organizations build **agents** (versioned prompts + a tool allowlist), upload **knowledge**, and run **executions** that retrieve tenant data, call tools, pause for **human approval** on consequential actions, and are metered against plan quotas. Everything runs locally; the default model is a deterministic **mock provider** so no API key or cost is needed.

## Run it (Windows: double-click `start.cmd`)
```
docker compose up -d --build     # first start ~2 min; then open http://localhost:3300
docker compose down              # stop
```
Demo logins (password `Password123!`; owners and the platform admin also need the MFA code, which the demo prints on screen): `owner@acme.test`, `builder@acme.test`, `operator@acme.test`, `auditor@acme.test`, `owner@globex.test`, `platform@agentsphere.test`. API docs: http://localhost:4300/docs.

Try in **Executions**: "What is the refund window?" → answered from Acme's knowledge, with a trace. `[send] email the customer` → pauses for approval. `[loop] go` → stopped by the step limit. `[unauthorized] go` → tool blocked. (These markers drive the mock model so failures can be reproduced on demand.)

## Run the tests (no Docker needed; needs Postgres 16, Redis, Python 3.13, Node 22)
```
createdb agentsphere_test
npm --prefix apps/api ci && npm --prefix apps/web ci
pip install -r services/gateway/requirements.txt pytest
npm test                # API (22 tests) + web
npm run test:gateway    # gateway (13 tests)
npm run evals           # prompt/behaviour regression dataset
```
Results of the last run are in `docs/TEST-REPORT.md`.

## Layout
| Path | What |
|---|---|
| `apps/api` | Express 5 + Postgres API: tenants, agents, prompts, tools, knowledge, executions, approvals, usage/billing, keys, secrets, audit |
| `apps/web` | Next.js UI (BFF with httpOnly cookies, role-aware navigation) |
| `services/gateway` | FastAPI model gateway + document pipeline (provider abstraction, fallback, streaming, ingestion, embeddings) |
| `docs/` | Architecture, security, governance, incidents/RCA, test report, Postman collection |

## Assessment map (A01–A15)
| # | Topic | Where it lives | Status |
|---|---|---|---|
| A01 | SaaS frontend | `apps/web/src/app/(erp)/*` (usage, agents + prompt versions + tool allowlist, executions with trace/cancel, approvals, knowledge upload, keys/secrets/audit, tenants), role-aware nav, loading/error/empty states | Done (no Playwright; unit-tested navigation rules) |
| A02 | Platform backend | `apps/api/src/modules/platform/*`, `executions/engine.ts`: RBAC, validation, idempotency, pagination, jobs | Done |
| A03 | Data architecture | `migrations/002_platform.sql`, ER diagram in `docs/ARCHITECTURE.md`; org_id on every table, append-only prompt versions, unique idempotency keys, usage ledger | Done |
| A04 | Platform security | `docs/SECURITY.md`; MFA for privileged roles, AES-256-GCM secrets, hashed scoped API keys, tenant scope, audit log, output redaction | Done |
| A05 | Document pipeline | `services/gateway/app/pipeline.py`: validate → extract → chunk → embed, deterministic hashes, duplicate detection, failed status | Done (text/markdown/csv/json; no PDF/OCR) |
| A06 | Model gateway | `services/gateway/app/{main,providers}.py`: `/v1/complete`, SSE stream, timeout/retry/fallback, usage measurement, request-id dedupe | Done |
| A07 | Orchestration engine | `executions/engine.ts`: bounded steps/cost/time/quota, persisted resumable state, approval pause, cancel | Done |
| A08 | Provider integrations | `providers.py` (mock + any OpenAI-compatible endpoint via env), cost calc, failure paths | Done (real provider untested: no key) |
| A09 | Docker infrastructure | `docker-compose.yml`, three Dockerfiles, healthchecks, memory limits, internal-only gateway | Done (compose built by user locally) |
| A10 | Git + prompt governance | `docs/GOVERNANCE.md`; immutable versions, explicit activation, change notes, audit | Done |
| A11 | CI/CD + evals | `.github/workflows/ci.yml`, `services/gateway/evals` (gate at 100%) | Written, **not run on GitHub** |
| A12 | Safety/reliability tests | `apps/api/tests/api/agentsphere.test.ts` (injection, tenant isolation, malformed output, loops, outage, limits) | Done |
| A13 | API docs | `apps/api/openapi.yaml`, `docs/AgentSphere.postman_collection.json`, `/docs` | Done (OpenAPI is route-level, minimal schemas) |
| A14 | Deployment | `docs/OPERATIONS.md` (deployment + backup/restore runbook) | **Local only by request**: no live URL |
| A15 | Incident simulation | `docs/OPERATIONS.md`: 5 drills, each reproducible with a test or marker, RCA and prevention | Done |

## Capstone rules and where they are enforced
- **Never read another tenant's knowledge:** every query carries `org_id` from the signed-in user (never from the request); retrieval filters chunks by org; other tenants' ids return 404. Tests: tenant isolation, cross-tenant agent/tool.
- **Never call an unauthorized tool:** the engine checks the model's tool against the agent's allowlist before running anything. Test: `[unauthorized]`.
- **Never expose secrets:** secrets are encrypted at rest, write-only through the API, and redacted from model output. Tests: secrets, API keys.
- **Execution and spending limits:** max steps, max cost, timeout, plan token quota, per-run cancel. Tests: loop, cost, quota.
- **Model output is untrusted:** strict schema parse, tool input validated against the tool's JSON schema, retrieved text wrapped as data with instruction-like lines removed, consequential tools need human approval.

## Known limitations (honest list)
Mock model by default; billing is simulated (no payment provider); no PDF/OCR ingestion; no Playwright E2E; CI file not executed; no live deployment or domain/HTTPS evidence; embeddings are a local hashing scheme (not semantic), stored as arrays rather than pgvector; secrets are not yet injectable into tools (stored and redacted only).
