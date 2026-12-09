/** Synthetic demo accounts (shown on the login page only when SHOW_DEMO_ACCOUNTS=true). */
export const DEMO_ACCOUNTS = [
  { email: 'owner@acme.test', role: 'Org owner, Acme (MFA)' },
  { email: 'builder@acme.test', role: 'AI builder, Acme' },
  { email: 'operator@acme.test', role: 'Workflow operator, Acme' },
  { email: 'auditor@acme.test', role: 'Auditor, Acme' },
  { email: 'owner@globex.test', role: 'Org owner, Globex (MFA)' },
  { email: 'platform@agentsphere.test', role: 'Platform admin (MFA)' },
] as const;
export const DEMO_PASSWORD = 'Password123!';
