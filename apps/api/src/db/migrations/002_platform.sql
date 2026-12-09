-- 002_platform: tenants, plans, agents, prompt versions, tools, knowledge, executions, approvals, usage, keys, secrets.
-- Every tenant-owned table carries org_id and every query filters on it (tenant isolation, docs/security.md).
CREATE TABLE plans (
  code                text PRIMARY KEY,
  name                text NOT NULL,
  monthly_token_quota integer NOT NULL CHECK (monthly_token_quota > 0),
  max_agents          integer NOT NULL CHECK (max_agents > 0),
  price_cents         integer NOT NULL CHECK (price_cents >= 0),
  overage_cents_per_1k integer NOT NULL DEFAULT 0
);

CREATE TABLE organizations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  slug       text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,40}$'),
  plan_code  text NOT NULL REFERENCES plans(code),
  status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE users ADD COLUMN org_id uuid REFERENCES organizations(id);
-- Everyone except platform admins belongs to exactly one tenant.
ALTER TABLE users ADD CONSTRAINT users_tenant_rule CHECK ((role = 'platform_admin') = (org_id IS NULL));
CREATE INDEX users_org_idx ON users (org_id);

CREATE TABLE agents (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES organizations(id),
  name             text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  description      text NOT NULL DEFAULT '',
  model            text NOT NULL DEFAULT 'mock-1',
  max_steps        integer NOT NULL DEFAULT 6 CHECK (max_steps BETWEEN 1 AND 12),
  max_cost_cents   integer NOT NULL DEFAULT 50 CHECK (max_cost_cents BETWEEN 1 AND 10000),
  timeout_seconds  integer NOT NULL DEFAULT 60 CHECK (timeout_seconds BETWEEN 5 AND 600),
  active_prompt_version integer,
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_by       uuid NOT NULL REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);

-- Prompt versions are immutable: a behaviour change is a NEW version that must be activated explicitly.
CREATE TABLE prompt_versions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations(id),
  agent_id      uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  version       integer NOT NULL CHECK (version > 0),
  system_prompt text NOT NULL CHECK (length(system_prompt) BETWEEN 5 AND 8000),
  change_note   text NOT NULL DEFAULT '',
  created_by    uuid NOT NULL REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, version)
);
CREATE TRIGGER prompt_versions_append_only BEFORE UPDATE OR DELETE ON prompt_versions FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE tools (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations(id),
  name          text NOT NULL CHECK (name ~ '^[a-z][a-z0-9_]{2,40}$'),
  description   text NOT NULL,
  input_schema  jsonb NOT NULL,
  consequential boolean NOT NULL DEFAULT false,     -- consequential tools pause for human approval
  enabled       boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);
-- Allowlist: an agent can call ONLY tools listed here.
CREATE TABLE agent_tools (
  agent_id uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  tool_id  uuid NOT NULL REFERENCES tools(id) ON DELETE CASCADE,
  PRIMARY KEY (agent_id, tool_id)
);

CREATE TABLE knowledge_sources (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organizations(id),
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  mime_type    text NOT NULL,
  content      text NOT NULL,
  content_hash text NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'failed')),
  error        text,
  chunk_count  integer NOT NULL DEFAULT 0,
  created_by   uuid NOT NULL REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, content_hash)
);
CREATE TABLE chunks (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organizations(id),
  source_id  uuid NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
  ord        integer NOT NULL,
  text       text NOT NULL,
  embedding  real[] NOT NULL,
  tsv        tsvector GENERATED ALWAYS AS (to_tsvector('english', text)) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_id, ord)
);
CREATE INDEX chunks_org_idx ON chunks (org_id);
CREATE INDEX chunks_tsv_idx ON chunks USING gin (tsv);

CREATE TABLE executions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES organizations(id),
  agent_id         uuid NOT NULL REFERENCES agents(id),
  prompt_version   integer NOT NULL,
  input            text NOT NULL CHECK (length(input) BETWEEN 1 AND 4000),
  status           text NOT NULL DEFAULT 'executing' CHECK (status IN ('executing', 'awaiting_approval', 'completed', 'failed', 'cancelled', 'rejected')),
  answer           text,
  error            text,
  steps_used       integer NOT NULL DEFAULT 0,
  tokens_used      integer NOT NULL DEFAULT 0,
  cost_cents       numeric(12,4) NOT NULL DEFAULT 0,
  cancel_requested boolean NOT NULL DEFAULT false,
  idempotency_key  text,
  created_by       uuid REFERENCES users(id),
  api_key_id       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  finished_at      timestamptz,
  UNIQUE (org_id, idempotency_key)
);
CREATE INDEX executions_org_idx ON executions (org_id, created_at DESC);

CREATE TABLE execution_steps (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organizations(id),
  execution_id uuid NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
  seq          integer NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('model', 'tool', 'approval', 'guard')),
  name         text NOT NULL,
  input        jsonb,
  output       jsonb,
  status       text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'error', 'blocked', 'pending')),
  tokens       integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (execution_id, seq)                       -- a replayed step cannot be recorded (or a tool action run) twice
);

CREATE TABLE approvals (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organizations(id),
  execution_id uuid NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
  step_seq     integer NOT NULL,
  tool_name    text NOT NULL,
  tool_input   jsonb NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by   uuid REFERENCES users(id),
  decided_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (execution_id, step_seq)
);

CREATE TABLE usage_records (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organizations(id),
  execution_id uuid REFERENCES executions(id),
  provider     text NOT NULL,
  tokens       integer NOT NULL CHECK (tokens >= 0),
  cost_cents   numeric(12,4) NOT NULL CHECK (cost_cents >= 0),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX usage_org_idx ON usage_records (org_id, created_at DESC);

-- Scoped API keys: only a hash is stored; the key is shown once at creation.
CREATE TABLE api_keys (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organizations(id),
  name         text NOT NULL,
  key_prefix   text NOT NULL,
  key_hash     text NOT NULL UNIQUE,
  scopes       text[] NOT NULL CHECK (scopes <@ ARRAY['executions:run', 'executions:read']),
  created_by   uuid NOT NULL REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz,
  last_used_at timestamptz
);

-- Encrypted secrets (AES-256-GCM). The API never returns the value.
CREATE TABLE secrets (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organizations(id),
  name       text NOT NULL CHECK (name ~ '^[A-Z][A-Z0-9_]{1,40}$'),
  ciphertext text NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);

CREATE TABLE outbox_events (
  id            bigserial PRIMARY KEY,
  type          text NOT NULL,
  payload       jsonb NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  dispatched_at timestamptz
);
CREATE INDEX outbox_events_pending_idx ON outbox_events (id) WHERE dispatched_at IS NULL;
CREATE TABLE failed_jobs (
  id        bigserial PRIMARY KEY,
  queue     text NOT NULL,
  job_name  text NOT NULL,
  job_id    text,
  payload   jsonb NOT NULL,
  error     text NOT NULL,
  attempts  integer NOT NULL,
  failed_at timestamptz NOT NULL DEFAULT now(),
  retried_at timestamptz
);
CREATE TABLE notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id),
  channel     text NOT NULL DEFAULT 'email',
  template    text NOT NULL,
  subject     text NOT NULL,
  body        text NOT NULL,
  dedupe_key  text NOT NULL UNIQUE,
  status      text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed')),
  attempts    integer NOT NULL DEFAULT 0,
  provider_message_id text,
  last_error  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz
);
