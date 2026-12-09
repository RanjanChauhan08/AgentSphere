/* eslint-disable @typescript-eslint/no-explicit-any -- rows/JSON from pg and model output are validated at the boundary */
import { Router, type Request, type RequestHandler } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { pool } from '../../db/pool.js';
import { withTransaction } from '../../db/tx.js';
import { recordAudit } from '../../lib/audit.js';
import { encryptSecret, randomToken, sha256 } from '../../lib/crypto.js';
import { AppError, conflict, forbidden, notFound } from '../../lib/errors.js';
import { sendData } from '../../lib/http.js';
import { sendList } from '../../lib/list.js';
import { pageQuerySchema } from '../../lib/pagination.js';
import { permissionsFor, type Permission } from '../../lib/permissions.js';
import { tenant } from '../../lib/scope.js';
import { requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ingestSource, search } from '../knowledge/service.js';
import { decideApproval, runExecution } from '../executions/engine.js';

export const platformRoutes = Router();
const ctx = (req: Request) => ({ actorId: req.auth!.userId, actorRole: req.auth!.role, requestId: req.requestId, ip: req.ip });
const org = (req: Request) => tenant(req.scope!);
const guard = (p: Permission): RequestHandler => requirePermission(p);
const id = z.object({ id: z.string().uuid() });
const uuidParam = validate({ params: id });
const v = (req: Request) => req.valid.body as any;

// ---- profile -------------------------------------------------------------------------------------------
platformRoutes.get('/me', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT u.id, u.email, u.full_name AS name, u.role, u.mfa_enabled, o.name AS org, o.plan_code AS plan
       FROM users u LEFT JOIN organizations o ON o.id = u.org_id WHERE u.id = $1`, [req.auth!.userId]);
  sendData(res, { ...rows[0], permissions: permissionsFor(req.auth!.role) });
});

// ---- tenants and users (platform admin / org owner) ----------------------------------------------------
platformRoutes.get('/orgs', guard('orgs:manage'), async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT o.id, o.name, o.slug, o.plan_code, o.status, o.created_at,
            (SELECT count(*)::int FROM users u WHERE u.org_id = o.id) AS users,
            (SELECT coalesce(sum(tokens),0)::int FROM usage_records r WHERE r.org_id = o.id AND r.created_at >= date_trunc('month', now())) AS tokens_this_month
       FROM organizations o ORDER BY o.created_at DESC`);
  sendData(res, rows);
});
platformRoutes.post('/orgs', guard('orgs:manage'), validate({ body: z.object({ name: z.string().min(2).max(120), slug: z.string().regex(/^[a-z0-9-]{2,40}$/), planCode: z.string().default('free') }) }), async (req, res) => {
  const b = v(req);
  try {
    const { rows } = await pool.query(`INSERT INTO organizations (name, slug, plan_code) VALUES ($1,$2,$3) RETURNING *`, [b.name, b.slug, b.planCode]);
    await recordAudit(pool, ctx(req), { action: 'org.create', entityType: 'organization', entityId: rows[0].id, after: rows[0] });
    sendData(res, rows[0], 201);
  } catch (e: any) {
    if (e.code === '23505') throw conflict('ORG_EXISTS', 'An organization with this slug already exists.');
    if (e.code === '23503') throw new AppError(422, 'UNKNOWN_PLAN', 'Unknown plan.');
    throw e;
  }
});
platformRoutes.patch('/orgs/:id', guard('orgs:manage'), validate({ params: id, body: z.object({ status: z.enum(['active', 'suspended']) }) }), async (req, res) => {
  const { rows } = await pool.query(`UPDATE organizations SET status = $2 WHERE id = $1 RETURNING *`, [req.params.id, v(req).status]);
  if (!rows[0]) throw notFound('Organization');
  await recordAudit(pool, ctx(req), { action: 'org.status', entityType: 'organization', entityId: rows[0].id, after: { status: rows[0].status } });
  sendData(res, rows[0]);
});

const newUser = z.object({
  email: z.string().trim().toLowerCase().email(), fullName: z.string().min(1).max(120),
  role: z.enum(['org_owner', 'ai_builder', 'workflow_operator', 'auditor']),
  password: z.string().min(12).max(128).regex(/[a-z]/).regex(/[A-Z]/).regex(/\d/),
  orgId: z.string().uuid().optional(),
});
platformRoutes.get('/users', guard('users:manage'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, email, full_name AS name, role, org_id, mfa_enabled, disabled_at FROM users WHERE ($1::uuid IS NULL OR org_id = $1) ORDER BY created_at DESC LIMIT 200`, [req.scope!.orgId]);
  sendData(res, rows);
});
platformRoutes.post('/users', guard('users:manage'), validate({ body: newUser }), async (req, res) => {
  const b = v(req);
  const orgId = req.scope!.orgId ?? b.orgId;
  if (!orgId) throw new AppError(422, 'ORG_REQUIRED', 'orgId is required.');
  // Owners may add members to their own org but not other owners; platform admins create the first owner.
  if (req.scope!.role === 'org_owner' && b.role === 'org_owner') throw forbidden('Only a platform administrator can create organization owners.');
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (email, full_name, password_hash, role, org_id, mfa_enabled) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, email, role, org_id`,
      [b.email, b.fullName, await bcrypt.hash(b.password, 10), b.role, orgId, b.role === 'org_owner']);
    await recordAudit(pool, ctx(req), { action: 'user.create', entityType: 'user', entityId: rows[0].id, orgId, after: { email: b.email, role: b.role } });
    sendData(res, rows[0], 201);
  } catch (e: any) {
    if (e.code === '23505') throw conflict('EMAIL_EXISTS', 'A user with this email already exists.');
    throw e;
  }
});

// ---- agents and prompt versions ------------------------------------------------------------------------
const agentBody = z.object({
  name: z.string().min(2).max(80), description: z.string().max(500).default(''), model: z.string().max(60).default('mock-1'),
  maxSteps: z.number().int().min(1).max(12).default(6), maxCostCents: z.number().int().min(1).max(10000).default(50),
  timeoutSeconds: z.number().int().min(5).max(600).default(60), systemPrompt: z.string().min(5).max(8000),
});
platformRoutes.get('/agents', guard('agents:read'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT a.*, coalesce((SELECT json_agg(t.name ORDER BY t.name) FROM agent_tools at JOIN tools t ON t.id = at.tool_id WHERE at.agent_id = a.id), '[]') AS tools
       FROM agents a WHERE a.org_id = $1 ORDER BY a.created_at DESC`, [org(req)]);
  sendData(res, rows);
});
platformRoutes.post('/agents', guard('agents:manage'), validate({ body: agentBody }), async (req, res) => {
  const b = v(req); const orgId = org(req);
  const plan = await pool.query(`SELECT pl.max_agents, (SELECT count(*)::int FROM agents WHERE org_id = $1) AS n FROM organizations o JOIN plans pl ON pl.code = o.plan_code WHERE o.id = $1`, [orgId]);
  if (plan.rows[0].n >= plan.rows[0].max_agents) throw new AppError(402, 'PLAN_LIMIT', 'Your plan\'s agent limit is reached. Upgrade to add more agents.');
  try {
    const out = await withTransaction(async (db) => {
      const a = (await db.query(
        `INSERT INTO agents (org_id, name, description, model, max_steps, max_cost_cents, timeout_seconds, active_prompt_version, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,1,$8) RETURNING *`,
        [orgId, b.name, b.description, b.model, b.maxSteps, b.maxCostCents, b.timeoutSeconds, req.auth!.userId])).rows[0];
      await db.query(`INSERT INTO prompt_versions (org_id, agent_id, version, system_prompt, change_note, created_by) VALUES ($1,$2,1,$3,'Initial version',$4)`, [orgId, a.id, b.systemPrompt, req.auth!.userId]);
      await recordAudit(db, ctx(req), { action: 'agent.create', entityType: 'agent', entityId: a.id, orgId, after: { name: a.name } });
      return a;
    });
    sendData(res, out, 201);
  } catch (e: any) {
    if (e.code === '23505') throw conflict('AGENT_EXISTS', 'An agent with this name already exists.');
    throw e;
  }
});
async function ownAgent(req: Request) {
  const { rows } = await pool.query('SELECT * FROM agents WHERE id = $1 AND org_id = $2', [req.params.id, org(req)]);
  if (!rows[0]) throw notFound('Agent');
  return rows[0];
}
platformRoutes.get('/agents/:id', uuidParam, guard('agents:read'), async (req, res) => {
  const a = await ownAgent(req);
  const prompts = await pool.query('SELECT version, system_prompt, change_note, created_at FROM prompt_versions WHERE agent_id = $1 ORDER BY version DESC', [a.id]);
  const tools = await pool.query('SELECT t.id, t.name FROM agent_tools at JOIN tools t ON t.id = at.tool_id WHERE at.agent_id = $1', [a.id]);
  sendData(res, { ...a, prompts: prompts.rows, tools: tools.rows });
});
platformRoutes.patch('/agents/:id', validate({ params: id, body: z.object({ maxSteps: z.number().int().min(1).max(12).optional(), maxCostCents: z.number().int().min(1).max(10000).optional(), timeoutSeconds: z.number().int().min(5).max(600).optional(), status: z.enum(['active', 'disabled']).optional() }) }), guard('agents:manage'), async (req, res) => {
  const a = await ownAgent(req); const b = v(req);
  const { rows } = await pool.query(
    `UPDATE agents SET max_steps = $2, max_cost_cents = $3, timeout_seconds = $4, status = $5 WHERE id = $1 RETURNING *`,
    [a.id, b.maxSteps ?? a.max_steps, b.maxCostCents ?? a.max_cost_cents, b.timeoutSeconds ?? a.timeout_seconds, b.status ?? a.status]);
  await recordAudit(pool, ctx(req), { action: 'agent.update', entityType: 'agent', entityId: a.id, orgId: a.org_id, before: { max_steps: a.max_steps, max_cost_cents: a.max_cost_cents, status: a.status }, after: b });
  sendData(res, rows[0]);
});
platformRoutes.post('/agents/:id/prompts', validate({ params: id, body: z.object({ systemPrompt: z.string().min(5).max(8000), changeNote: z.string().min(3).max(300) }) }), guard('agents:manage'), async (req, res) => {
  const a = await ownAgent(req); const b = v(req);
  const out = await withTransaction(async (db) => {
    const n = (await db.query('SELECT coalesce(max(version),0)+1 AS v FROM prompt_versions WHERE agent_id = $1', [a.id])).rows[0].v;
    await db.query(`INSERT INTO prompt_versions (org_id, agent_id, version, system_prompt, change_note, created_by) VALUES ($1,$2,$3,$4,$5,$6)`, [a.org_id, a.id, n, b.systemPrompt, b.changeNote, req.auth!.userId]);
    await recordAudit(db, ctx(req), { action: 'prompt.version', entityType: 'agent', entityId: a.id, orgId: a.org_id, after: { version: n, note: b.changeNote } });
    return { version: n, active: a.active_prompt_version };
  });
  sendData(res, out, 201); // a new version is NOT live until it is activated
});
platformRoutes.post('/agents/:id/prompts/:version/activate', validate({ params: z.object({ id: z.string().uuid(), version: z.coerce.number().int().positive() }) }), guard('agents:manage'), async (req, res) => {
  const a = await ownAgent(req);
  const ok = await pool.query('SELECT 1 FROM prompt_versions WHERE agent_id = $1 AND version = $2', [a.id, req.params.version]);
  if (!ok.rowCount) throw notFound('Prompt version');
  await pool.query('UPDATE agents SET active_prompt_version = $2 WHERE id = $1', [a.id, req.params.version]);
  await recordAudit(pool, ctx(req), { action: 'prompt.activate', entityType: 'agent', entityId: a.id, orgId: a.org_id, before: { version: a.active_prompt_version }, after: { version: Number(req.params.version) } });
  sendData(res, { active: Number(req.params.version) });
});
platformRoutes.put('/agents/:id/tools', validate({ params: id, body: z.object({ toolIds: z.array(z.string().uuid()).max(30) }) }), guard('agents:manage'), async (req, res) => {
  const a = await ownAgent(req); const ids: string[] = v(req).toolIds;
  const own = await pool.query('SELECT id FROM tools WHERE org_id = $1 AND id = ANY($2)', [a.org_id, ids]);
  if (own.rowCount !== new Set(ids).size) throw new AppError(422, 'UNKNOWN_TOOL', 'One or more tools do not exist in your organization.');
  await withTransaction(async (db) => {
    await db.query('DELETE FROM agent_tools WHERE agent_id = $1', [a.id]);
    for (const t of own.rows) await db.query('INSERT INTO agent_tools (agent_id, tool_id) VALUES ($1,$2)', [a.id, t.id]);
    await recordAudit(db, ctx(req), { action: 'agent.tools', entityType: 'agent', entityId: a.id, orgId: a.org_id, after: { toolIds: ids } });
  });
  sendData(res, { toolIds: ids });
});

// ---- tool registry -------------------------------------------------------------------------------------
platformRoutes.get('/tools', guard('agents:read'), async (req, res) => {
  sendData(res, (await pool.query('SELECT id, name, description, input_schema, consequential, enabled FROM tools WHERE org_id = $1 ORDER BY name', [org(req)])).rows);
});
platformRoutes.post('/tools', guard('tools:manage'), validate({ body: z.object({ name: z.string().regex(/^[a-z][a-z0-9_]{2,40}$/), description: z.string().min(5).max(300), inputSchema: z.object({ type: z.literal('object'), properties: z.record(z.any()).default({}), required: z.array(z.string()).default([]) }), consequential: z.boolean().default(false) }) }), async (req, res) => {
  const b = v(req);
  try {
    const { rows } = await pool.query(`INSERT INTO tools (org_id, name, description, input_schema, consequential) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [org(req), b.name, b.description, JSON.stringify(b.inputSchema), b.consequential]);
    await recordAudit(pool, ctx(req), { action: 'tool.create', entityType: 'tool', entityId: rows[0].id, orgId: org(req), after: { name: b.name, consequential: b.consequential } });
    sendData(res, rows[0], 201);
  } catch (e: any) {
    if (e.code === '23505') throw conflict('TOOL_EXISTS', 'A tool with this name already exists.');
    throw e;
  }
});

// ---- knowledge -----------------------------------------------------------------------------------------
platformRoutes.get('/knowledge', guard('knowledge:read'), async (req, res) => {
  sendData(res, (await pool.query('SELECT id, name, mime_type, status, error, chunk_count, created_at FROM knowledge_sources WHERE org_id = $1 ORDER BY created_at DESC', [org(req)])).rows);
});
platformRoutes.post('/knowledge', guard('knowledge:manage'), validate({ body: z.object({ name: z.string().min(1).max(200), mimeType: z.enum(['text/plain', 'text/markdown', 'text/csv', 'application/json']), content: z.string().min(1).max(200_000).refine((v) => !v.includes('\u0000'), 'Binary content is not allowed') }) }), async (req, res) => {
  const b = v(req); const orgId = org(req);
  try {
    const { rows } = await pool.query(
      `INSERT INTO knowledge_sources (org_id, name, mime_type, content, content_hash, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, name, status`,
      [orgId, b.name, b.mimeType, b.content, sha256(b.content), req.auth!.userId]);
    await recordAudit(pool, ctx(req), { action: 'knowledge.upload', entityType: 'knowledge_source', entityId: rows[0].id, orgId, after: { name: b.name } });
    const result = await ingestSource(orgId, rows[0].id).catch(() => ({ status: 'failed' }));
    sendData(res, { ...rows[0], ...result }, 201);
  } catch (e: any) {
    if (e.code === '23505') throw conflict('DUPLICATE_DOCUMENT', 'This document was already uploaded.');
    throw e;
  }
});
platformRoutes.post('/knowledge/:id/reindex', uuidParam, guard('knowledge:manage'), async (req, res) => {
  sendData(res, await ingestSource(org(req), String(req.params.id)));
});
platformRoutes.get('/knowledge/search', guard('knowledge:read'), validate({ query: z.object({ q: z.string().min(1).max(300) }) }), async (req, res) => {
  sendData(res, await search(pool, org(req), (req.valid.query as any).q));
});

// ---- executions and approvals --------------------------------------------------------------------------
export async function startExecution(orgId: string, agentId: string, input: string, by: { userId?: string; apiKeyId?: string }, key?: string) {
  const a = (await pool.query(`SELECT a.*, o.status AS org_status FROM agents a JOIN organizations o ON o.id = a.org_id WHERE a.id = $1 AND a.org_id = $2`, [agentId, orgId])).rows[0];
  if (!a) throw notFound('Agent');
  if (a.org_status !== 'active') throw new AppError(403, 'ORG_SUSPENDED', 'This organization is suspended.');
  if (a.status !== 'active') throw new AppError(409, 'AGENT_DISABLED', 'This agent is disabled.');
  const ins = await pool.query(
    `INSERT INTO executions (org_id, agent_id, prompt_version, input, idempotency_key, created_by, api_key_id) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (org_id, idempotency_key) DO NOTHING RETURNING id`,
    [orgId, agentId, a.active_prompt_version, input, key ?? null, by.userId ?? null, by.apiKeyId ?? null]);
  if (!ins.rows[0]) return { id: (await pool.query('SELECT id FROM executions WHERE org_id = $1 AND idempotency_key = $2', [orgId, key])).rows[0].id, replayed: true };
  await runExecution(ins.rows[0].id);
  return { id: ins.rows[0].id, replayed: false };
}
export async function loadExecution(orgId: string, execId: string) {
  const e = (await pool.query(`SELECT e.*, a.name AS agent_name FROM executions e JOIN agents a ON a.id = e.agent_id WHERE e.id = $1 AND e.org_id = $2`, [execId, orgId])).rows[0];
  if (!e) throw notFound('Execution');
  const steps = (await pool.query('SELECT seq, kind, name, input, output, status, tokens, created_at FROM execution_steps WHERE execution_id = $1 ORDER BY seq', [execId])).rows;
  const approval = (await pool.query(`SELECT id, tool_name, tool_input, status FROM approvals WHERE execution_id = $1 ORDER BY step_seq DESC LIMIT 1`, [execId])).rows[0] ?? null;
  return { ...e, steps, approval };
}
platformRoutes.get('/executions', guard('executions:read'), validate({ query: pageQuerySchema }), async (req, res) => {
  await sendList(res, pool, `SELECT e.id, e.agent_id, a.name AS agent_name, e.input, e.status, e.steps_used, e.tokens_used, e.cost_cents, e.error, e.created_at FROM executions e JOIN agents a ON a.id = e.agent_id WHERE e.org_id = $1`, [org(req)], 'e', req.valid.query as any);
});
platformRoutes.post('/executions', guard('executions:run'), validate({ body: z.object({ agentId: z.string().uuid(), input: z.string().min(1).max(4000) }) }), async (req, res) => {
  const b = v(req);
  const r = await startExecution(org(req), b.agentId, b.input, { userId: req.auth!.userId }, req.header('idempotency-key') ?? undefined);
  sendData(res, await loadExecution(org(req), r.id), r.replayed ? 200 : 201);
});
platformRoutes.get('/executions/:id', uuidParam, guard('executions:read'), async (req, res) => sendData(res, await loadExecution(org(req), String(req.params.id))));
platformRoutes.post('/executions/:id/cancel', uuidParam, guard('executions:run'), async (req, res) => {
  const orgId = org(req);
  const { rows } = await pool.query(
    `UPDATE executions SET cancel_requested = true, status = CASE WHEN status = 'awaiting_approval' THEN 'cancelled' ELSE status END,
            finished_at = CASE WHEN status = 'awaiting_approval' THEN now() ELSE finished_at END
      WHERE id = $1 AND org_id = $2 AND status IN ('executing', 'awaiting_approval') RETURNING id`, [req.params.id, orgId]);
  if (!rows[0]) throw conflict('NOT_CANCELLABLE', 'This execution has already finished.');
  await pool.query(`UPDATE approvals SET status = 'rejected', decided_at = now() WHERE execution_id = $1 AND status = 'pending'`, [req.params.id]);
  await recordAudit(pool, ctx(req), { action: 'execution.cancel', entityType: 'execution', entityId: String(req.params.id), orgId });
  sendData(res, await loadExecution(orgId, String(req.params.id)));
});
platformRoutes.get('/approvals', guard('executions:read'), async (req, res) => {
  sendData(res, (await pool.query(
    `SELECT ap.id, ap.execution_id, ap.tool_name, ap.tool_input, ap.status, ap.created_at, e.input AS execution_input, a.name AS agent_name
       FROM approvals ap JOIN executions e ON e.id = ap.execution_id JOIN agents a ON a.id = e.agent_id
      WHERE ap.org_id = $1 ORDER BY (ap.status = 'pending') DESC, ap.created_at DESC LIMIT 100`, [org(req)])).rows);
});
platformRoutes.post('/approvals/:id/decision', validate({ params: id, body: z.object({ decision: z.enum(['approve', 'reject']) }) }), guard('approvals:decide'), async (req, res) => {
  const a = await decideApproval(org(req), String(req.params.id), req.auth!.userId, v(req).decision === 'approve');
  if (!a) throw conflict('ALREADY_DECIDED', 'This approval was already decided (or does not exist).');
  await recordAudit(pool, ctx(req), { action: `approval.${v(req).decision}`, entityType: 'approval', entityId: a.id, orgId: org(req), after: { tool: a.tool_name } });
  sendData(res, await loadExecution(org(req), a.execution_id));
});

// ---- usage and billing simulation ----------------------------------------------------------------------
platformRoutes.get('/usage', guard('usage:read'), async (req, res) => {
  const orgId = org(req);
  const daily = await pool.query(`SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, sum(tokens)::int AS tokens, round(sum(cost_cents)::numeric, 2) AS cost_cents, count(DISTINCT execution_id)::int AS executions FROM usage_records WHERE org_id = $1 AND created_at > now() - interval '14 days' GROUP BY 1 ORDER BY 1`, [orgId]);
  const byAgent = await pool.query(`SELECT a.name, sum(r.tokens)::int AS tokens, round(sum(r.cost_cents)::numeric, 2) AS cost_cents FROM usage_records r JOIN executions e ON e.id = r.execution_id JOIN agents a ON a.id = e.agent_id WHERE r.org_id = $1 AND r.created_at >= date_trunc('month', now()) GROUP BY a.name ORDER BY 2 DESC`, [orgId]);
  sendData(res, { daily: daily.rows, byAgent: byAgent.rows });
});
platformRoutes.get('/billing', guard('usage:read'), async (req, res) => {
  const orgId = org(req);
  const { rows } = await pool.query(
    `SELECT pl.code, pl.name, pl.monthly_token_quota, pl.price_cents, pl.overage_cents_per_1k,
            (SELECT coalesce(sum(tokens),0)::int FROM usage_records r WHERE r.org_id = o.id AND r.created_at >= date_trunc('month', now())) AS tokens_used
       FROM organizations o JOIN plans pl ON pl.code = o.plan_code WHERE o.id = $1`, [orgId]);
  const r = rows[0]; const over = Math.max(0, r.tokens_used - r.monthly_token_quota);
  sendData(res, { plan: r.code, planName: r.name, quota: r.monthly_token_quota, tokensUsed: r.tokens_used, overageTokens: over, estimatedInvoiceCents: r.price_cents + Math.ceil((over / 1000) * r.overage_cents_per_1k), simulated: true });
});
platformRoutes.get('/plans', async (_req, res) => sendData(res, (await pool.query('SELECT * FROM plans ORDER BY price_cents')).rows));
platformRoutes.post('/billing/plan', guard('billing:manage'), validate({ body: z.object({ planCode: z.string().min(2).max(30) }) }), async (req, res) => {
  const r = await pool.query('UPDATE organizations SET plan_code = $2 WHERE id = $1 AND EXISTS (SELECT 1 FROM plans WHERE code = $2) RETURNING plan_code', [org(req), v(req).planCode]);
  if (!r.rows[0]) throw new AppError(422, 'UNKNOWN_PLAN', 'Unknown plan.');
  await recordAudit(pool, ctx(req), { action: 'billing.plan', entityType: 'organization', entityId: org(req), orgId: org(req), after: { plan: r.rows[0].plan_code } });
  sendData(res, { plan: r.rows[0].plan_code });
});

// ---- API keys and secrets ------------------------------------------------------------------------------
platformRoutes.get('/api-keys', guard('keys:manage'), async (req, res) => sendData(res, (await pool.query('SELECT id, name, key_prefix, scopes, created_at, revoked_at, last_used_at FROM api_keys WHERE org_id = $1 ORDER BY created_at DESC', [org(req)])).rows));
platformRoutes.post('/api-keys', guard('keys:manage'), validate({ body: z.object({ name: z.string().min(2).max(80), scopes: z.array(z.enum(['executions:run', 'executions:read'])).min(1) }) }), async (req, res) => {
  const key = `asp_${randomToken(24)}`;
  const { rows } = await pool.query(`INSERT INTO api_keys (org_id, name, key_prefix, key_hash, scopes, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, name, key_prefix, scopes`, [org(req), v(req).name, key.slice(0, 8), sha256(key), v(req).scopes, req.auth!.userId]);
  await recordAudit(pool, ctx(req), { action: 'apikey.create', entityType: 'api_key', entityId: rows[0].id, orgId: org(req), after: { scopes: v(req).scopes } });
  sendData(res, { ...rows[0], key, note: 'Copy this key now; it cannot be shown again.' }, 201);
});
platformRoutes.delete('/api-keys/:id', uuidParam, guard('keys:manage'), async (req, res) => {
  const r = await pool.query('UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND org_id = $2 AND revoked_at IS NULL RETURNING id', [req.params.id, org(req)]);
  if (!r.rows[0]) throw notFound('API key');
  await recordAudit(pool, ctx(req), { action: 'apikey.revoke', entityType: 'api_key', entityId: String(req.params.id), orgId: org(req) });
  sendData(res, { revoked: true });
});
platformRoutes.get('/secrets', guard('secrets:manage'), async (req, res) => sendData(res, (await pool.query('SELECT id, name, created_at FROM secrets WHERE org_id = $1 ORDER BY name', [org(req)])).rows));
platformRoutes.post('/secrets', guard('secrets:manage'), validate({ body: z.object({ name: z.string().regex(/^[A-Z][A-Z0-9_]{1,40}$/), value: z.string().min(6).max(2000) }) }), async (req, res) => {
  try {
    const { rows } = await pool.query(`INSERT INTO secrets (org_id, name, ciphertext, created_by) VALUES ($1,$2,$3,$4) RETURNING id, name`, [org(req), v(req).name, encryptSecret(v(req).value, env.SECRETS_KEY), req.auth!.userId]);
    await recordAudit(pool, ctx(req), { action: 'secret.create', entityType: 'secret', entityId: rows[0].id, orgId: org(req), after: { name: v(req).name } });
    sendData(res, rows[0], 201);
  } catch (e: any) {
    if (e.code === '23505') throw conflict('SECRET_EXISTS', 'A secret with this name already exists.');
    throw e;
  }
});

// ---- audit ---------------------------------------------------------------------------------------------
platformRoutes.get('/audit', guard('audit:read'), validate({ query: pageQuerySchema }), async (req, res) => {
  await sendList(res, pool, `SELECT ae.id, ae.action, ae.entity_type, ae.entity_id, ae.actor_role, u.email AS actor_email, ae.after, ae.created_at FROM audit_events ae LEFT JOIN users u ON u.id = ae.actor_id WHERE ae.org_id = $1`, [org(req)], 'ae', req.valid.query as any);
});
