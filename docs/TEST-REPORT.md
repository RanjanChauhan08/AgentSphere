# Test report (captured in the build sandbox)
| Suite | Result |
|---|---|
| API (vitest, real Postgres + Redis + gateway process) | 22 passed |
| Web (vitest) | 3 passed; `next build` OK; `tsc` OK |
| Gateway (pytest) | 13 passed |
| Prompt/behaviour evals | 4/4 (pass rate 1.0) |
| Lint / typecheck (API) | clean |

Covered behaviours: tool-grounded answers with trace and usage, tenant isolation (retrieval, agents, tools), unauthorized tool block, malformed output, invalid tool input, runaway loop, cost limit, monthly quota, provider fallback and total outage, idempotent execution, approval approve/reject/double-approve/cancel, prompt injection removal, duplicate/binary documents, immutable prompt versions + activation, role enforcement, platform admin isolation, encrypted write-only secrets, scoped/revocable API keys, tenant-scoped audit, billing simulation and plan limits.
Not run here: Docker build of the images, GitHub Actions, browser E2E.
