import { describe, expect, it } from 'vitest';
import { canAccess, homeFor } from '../../src/lib/auth/roles';
import { navFor } from '../../src/lib/navigation';

describe('role navigation', () => {
  it('only platform admins reach tenant management', () => {
    expect(canAccess('platform_admin', '/admin')).toBe(true);
    expect(canAccess('org_owner', '/admin')).toBe(false);
    expect(canAccess('platform_admin', '/agents')).toBe(false);
  });
  it('operators cannot open billing or secrets pages', () => {
    expect(canAccess('workflow_operator', '/dashboard')).toBe(false);
    expect(canAccess('workflow_operator', '/settings')).toBe(false);
    expect(canAccess('workflow_operator', '/executions')).toBe(true);
  });
  it('lands each role on a page it may open', () => {
    for (const r of ['org_owner', 'ai_builder', 'workflow_operator', 'auditor', 'platform_admin'] as const) {
      expect(canAccess(r, homeFor(r))).toBe(true);
      expect(navFor(r).length).toBeGreaterThan(0);
    }
  });
});
