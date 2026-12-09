/** Role-based access (least privilege). Tenant scoping is separate: lib/scope.ts pins every query to the caller's org. */
export const ROLES = ['org_owner', 'ai_builder', 'workflow_operator', 'auditor', 'platform_admin'] as const;
export type Role = (typeof ROLES)[number];

const TENANT = ['org_owner', 'ai_builder', 'workflow_operator', 'auditor'] as const;
const PERMISSIONS = {
  'agents:read': TENANT,
  'agents:manage': ['org_owner', 'ai_builder'],
  'tools:manage': ['org_owner', 'ai_builder'],
  'knowledge:read': TENANT,
  'knowledge:manage': ['org_owner', 'ai_builder'],
  'executions:read': TENANT,
  'executions:run': ['org_owner', 'ai_builder', 'workflow_operator'],
  'approvals:decide': ['org_owner', 'workflow_operator'],
  'usage:read': TENANT,
  'billing:manage': ['org_owner'],
  'keys:manage': ['org_owner'],
  'secrets:manage': ['org_owner'],
  'users:manage': ['org_owner', 'platform_admin'],
  'audit:read': ['org_owner', 'auditor'],
  'orgs:manage': ['platform_admin'],
  'jobs:manage': ['platform_admin'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;
export const can = (role: Role, permission: Permission): boolean => (PERMISSIONS[permission] as readonly Role[]).includes(role);
export const permissionsFor = (role: Role) => (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(role, p));
export const permissionMatrix = () => PERMISSIONS;
