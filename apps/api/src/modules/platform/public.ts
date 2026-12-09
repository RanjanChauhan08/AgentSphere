/* eslint-disable @typescript-eslint/no-explicit-any -- rows/JSON from pg and model output are validated at the boundary */
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { sha256 } from '../../lib/crypto.js';
import { AppError, notFound } from '../../lib/errors.js';
import { sendData } from '../../lib/http.js';
import { validate } from '../../middleware/validate.js';
import { loadExecution, startExecution } from './routes.js';

/** Machine access: a scoped API key (hash lookup) pins the call to ONE organization and ONE scope. */
const apiKey = (scope: string): RequestHandler => async (req, _res, next) => {
  const key = req.header('x-api-key');
  if (!key) return next(new AppError(401, 'UNAUTHENTICATED', 'Missing X-Api-Key.'));
  const { rows } = await pool.query(`UPDATE api_keys SET last_used_at = now() WHERE key_hash = $1 AND revoked_at IS NULL RETURNING id, org_id, scopes`, [sha256(key)]);
  const k = rows[0];
  if (!k) return next(new AppError(401, 'UNAUTHENTICATED', 'Invalid or revoked API key.'));
  if (!k.scopes.includes(scope)) return next(new AppError(403, 'FORBIDDEN', `This key lacks the ${scope} scope.`));
  (req as any).apiKey = k;
  next();
};

export const publicRoutes = Router();
publicRoutes.post('/executions', apiKey('executions:run'), validate({ body: z.object({ agentId: z.string().uuid(), input: z.string().min(1).max(4000) }) }), async (req, res) => {
  const k = (req as any).apiKey; const b = req.valid.body as any;
  const r = await startExecution(k.org_id, b.agentId, b.input, { apiKeyId: k.id }, req.header('idempotency-key') ?? undefined);
  sendData(res, await loadExecution(k.org_id, r.id), r.replayed ? 200 : 201);
});
publicRoutes.get('/executions/:id', apiKey('executions:read'), async (req, res) => {
  if (!/^[0-9a-f-]{36}$/.test(String(req.params.id))) throw notFound('Execution');
  sendData(res, await loadExecution((req as any).apiKey.org_id, String(req.params.id)));
});
