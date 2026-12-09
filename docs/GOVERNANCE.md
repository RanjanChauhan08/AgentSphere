# Git, prompt and tool-schema governance (A10)

- **Branching:** `main` is protected; work on short-lived `feat/*`, `fix/*`; squash-merge with a message that says *why*. Conventional prefixes (`feat:`, `fix:`, `docs:`, `test:`).
- **Prompts are data, not code.** Each change creates a new immutable `prompt_versions` row (DB trigger blocks UPDATE/DELETE) with a required change note. A new version is **not live** until someone with `agents:manage` activates it; activation is audited (`prompt.activate`). Every execution records the `prompt_version` it ran with, so any answer can be traced to the exact prompt. Rollback = activate the previous version.
- **Tool schemas:** a tool's `input_schema` is validated on every call. Changing a schema or marking a tool consequential goes through PR review (the seed file and migrations are the source of truth for built-ins); per-tenant tools are changed by owners/builders and audited.
- **Eval gate:** `services/gateway/evals/dataset.v1.json` is versioned with the code; CI fails if the pass rate drops below 100%. Add a case for every incident (see OPERATIONS.md).
- **Review checklist for a prompt/tool PR:** does it widen tool access? does it change what is sent to the model? does an eval cover it? is the rollback version known?
