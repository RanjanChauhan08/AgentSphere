/**
 * Tenant isolation. Every authenticated user (except platform admins) belongs to ONE organization;
 * services receive `scope.orgId` and put it in every query. A record of another tenant is reported as
 * "not found", so ids never leak across tenants. Retrieval, tools and executions use the same scope.
 */
import type { RequestHandler } from 'express';
import { pool, type Db } from '../db/pool.js';
import { forbidden, notFound } from './errors.js';
import type { Role } from './permissions.js';

export interface Scope {
  userId: string;
  role: Role;
  /** null only for platform admins, who manage tenants but cannot read tenant data. */
  orgId: string | null;
}

export async function loadScope(db: Db, userId: string): Promise<Scope> {
  const { rows } = await db.query(`SELECT id, role, org_id FROM users WHERE id = $1`, [userId]);
  const r = rows[0];
  if (!r) throw forbidden('Unknown user.');
  return { userId: r.id, role: r.role, orgId: r.org_id };
}

export const withScope: RequestHandler = async (req, _res, next) => {
  try {
    req.scope = await loadScope(pool, req.auth!.userId);
    next();
  } catch (err) {
    next(err);
  }
};

/** The tenant of a tenant-data route. Platform admins have none and are refused. */
export function tenant(scope: Scope): string {
  if (!scope.orgId) throw forbidden('Platform administrators cannot access tenant data.');
  return scope.orgId;
}

export function assertTenant<T extends { org_id: string }>(scope: Scope, record: T | undefined, what: string): T {
  if (!record || record.org_id !== scope.orgId) throw notFound(what);
  return record;
}
