export const ROLES = ['org_owner', 'ai_builder', 'workflow_operator', 'auditor', 'platform_admin'] as const;
export type Role = (typeof ROLES)[number];
export const isRole = (v: unknown): v is Role => typeof v === 'string' && (ROLES as readonly string[]).includes(v);
export const ROLE_LABELS: Record<Role, string> = {
  org_owner: 'Organization owner', ai_builder: 'AI builder', workflow_operator: 'Workflow operator', auditor: 'Auditor', platform_admin: 'Platform administrator',
};
export const homeFor = (role: Role) => (role === 'platform_admin' ? '/admin' : role === 'workflow_operator' ? '/executions' : '/dashboard');

/** Pages and the roles that may open them. The API enforces the same rules on every call. */
const TENANT: Role[] = ['org_owner', 'ai_builder', 'workflow_operator', 'auditor'];
export const PAGES: { href: string; label: string; roles: Role[] }[] = [
  { href: '/dashboard', label: 'Usage & billing', roles: ['org_owner', 'ai_builder', 'auditor'] },
  { href: '/agents', label: 'Agents', roles: ['org_owner', 'ai_builder', 'workflow_operator', 'auditor'] },
  { href: '/executions', label: 'Executions', roles: TENANT },
  { href: '/approvals', label: 'Approvals', roles: ['org_owner', 'workflow_operator', 'auditor'] },
  { href: '/knowledge', label: 'Knowledge', roles: TENANT },
  { href: '/settings', label: 'Keys, secrets & audit', roles: ['org_owner', 'auditor'] },
  { href: '/admin', label: 'Tenants', roles: ['platform_admin'] },
];
const matches = (p: string, prefix: string) => p === prefix || p.startsWith(`${prefix}/`);
export const isProtectedPath = (p: string) => PAGES.some((x) => matches(p, x.href));
export const canAccess = (role: Role, p: string) => {
  const page = PAGES.find((x) => matches(p, x.href));
  return !page || page.roles.includes(role);
};
