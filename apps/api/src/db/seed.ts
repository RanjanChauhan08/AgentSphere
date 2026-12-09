/** Synthetic demo data (no real people or companies). All accounts use the password in DEMO_PASSWORD. */
import bcrypt from 'bcryptjs';
import { pool } from './pool.js';
import { ingestSource } from '../modules/knowledge/service.js';
import { sha256 } from '../lib/crypto.js';

export const DEMO_PASSWORD = 'Password123!';
const TOOLS = [
  ['search_knowledge', 'Search this organization\'s knowledge base.', { type: 'object', properties: { query: { type: 'string', maxLength: 300 } }, required: ['query'] }, false],
  ['get_current_time', 'Get the current UTC time.', { type: 'object', properties: {}, required: [] }, false],
  ['send_email', 'Send an email to a customer (simulated).', { type: 'object', properties: { to: { type: 'string', maxLength: 200 }, subject: { type: 'string', maxLength: 200 }, body: { type: 'string', maxLength: 2000 } }, required: ['to', 'subject'] }, true],
  ['create_ticket', 'Open a support ticket (simulated).', { type: 'object', properties: { title: { type: 'string', maxLength: 200 } }, required: ['title'] }, true],
] as const;

export async function seed() {
  const { rows: existing } = await pool.query('SELECT count(*)::int AS n FROM organizations');
  if (existing[0].n > 0) return;
  await pool.query(`INSERT INTO plans (code, name, monthly_token_quota, max_agents, price_cents, overage_cents_per_1k) VALUES
    ('free', 'Free', 20000, 3, 0, 0), ('pro', 'Pro', 500000, 25, 4900, 50), ('enterprise', 'Enterprise', 5000000, 200, 49900, 30)`);
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const orgs: Record<string, string> = {};
  for (const [slug, name, plan] of [['acme', 'Acme Retail (synthetic)', 'pro'], ['globex', 'Globex Labs (synthetic)', 'free']]) {
    orgs[slug!] = (await pool.query('INSERT INTO organizations (name, slug, plan_code) VALUES ($1,$2,$3) RETURNING id', [name, slug, plan])).rows[0].id;
  }
  const users: [string, string, string, string | null][] = [
    ['platform@agentsphere.test', 'Platform Admin', 'platform_admin', null],
    ['owner@acme.test', 'Olivia Owner', 'org_owner', 'acme'], ['builder@acme.test', 'Ben Builder', 'ai_builder', 'acme'],
    ['operator@acme.test', 'Opal Operator', 'workflow_operator', 'acme'], ['auditor@acme.test', 'Aria Auditor', 'auditor', 'acme'],
    ['owner@globex.test', 'Gabe Owner', 'org_owner', 'globex'], ['builder@globex.test', 'Gina Builder', 'ai_builder', 'globex'],
  ];
  const ids: Record<string, string> = {};
  for (const [email, name, role, slug] of users)
    ids[email] = (await pool.query(
      `INSERT INTO users (email, full_name, password_hash, role, org_id, mfa_enabled) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [email, name, hash, role, slug ? orgs[slug] : null, role === 'org_owner' || role === 'platform_admin'])).rows[0].id;

  for (const slug of ['acme', 'globex']) {
    const orgId = orgs[slug]!;
    const toolIds: Record<string, string> = {};
    for (const [n, d, s, c] of TOOLS)
      toolIds[n] = (await pool.query('INSERT INTO tools (org_id, name, description, input_schema, consequential) VALUES ($1,$2,$3,$4,$5) RETURNING id', [orgId, n, d, JSON.stringify(s), c])).rows[0].id;
    const by = ids[slug === 'acme' ? 'builder@acme.test' : 'builder@globex.test']!;
    const agent = (await pool.query(
      `INSERT INTO agents (org_id, name, description, active_prompt_version, created_by) VALUES ($1,$2,$3,1,$4) RETURNING id`,
      [orgId, slug === 'acme' ? 'Support Assistant' : 'Research Bot', 'Answers questions from the knowledge base.', by])).rows[0].id;
    await pool.query(`INSERT INTO prompt_versions (org_id, agent_id, version, system_prompt, change_note, created_by) VALUES ($1,$2,1,$3,'Initial version',$4)`,
      [orgId, agent, 'You are a careful assistant. Answer only from the knowledge base and cite the source.', by]);
    for (const t of slug === 'acme' ? ['search_knowledge', 'send_email', 'create_ticket'] : ['search_knowledge'])
      await pool.query('INSERT INTO agent_tools (agent_id, tool_id) VALUES ($1,$2)', [agent, toolIds[t]]);
    const doc = slug === 'acme'
      ? ['Refund policy', 'Acme refund policy: customers may return unused items within 30 days for a full refund. Refunds are paid to the original payment method within 5 business days. Shipping fees are not refunded.']
      : ['Globex roadmap (confidential)', 'Globex confidential roadmap: project Nebula launches in March. The internal codename for the new battery is Aurora-7.'];
    const src = (await pool.query(`INSERT INTO knowledge_sources (org_id, name, mime_type, content, content_hash, created_by) VALUES ($1,$2,'text/plain',$3,$4,$5) RETURNING id`, [orgId, doc[0], doc[1], sha256(doc[1]!), by])).rows[0].id;
    await ingestSource(orgId, src).catch(() => undefined);
  }
  return { orgs, ids };
}

// Run directly (`node dist/db/seed.js`, as the compose "migrate" service does).
if (process.argv[1] && /seed\.(js|ts)$/.test(process.argv[1])) {
  try {
    await seed();
    console.log('seed complete');
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
