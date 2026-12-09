'use client';

import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/layout/PageHeader';
import { DataTable } from '@/components/ui/DataTable';
import { useData } from '@/lib/queries';

interface Billing { plan: string; planName: string; quota: number; tokensUsed: number; overageTokens: number; estimatedInvoiceCents: number }
interface Usage { daily: { day: string; tokens: number; cost_cents: string; executions: number }[]; byAgent: { name: string; tokens: number; cost_cents: string }[] }

export default function Dashboard() {
  const billing = useData<Billing>('billing');
  const usage = useData<Usage>('usage');
  const b = billing.data;
  const pct = b ? Math.min(100, Math.round((b.tokensUsed / b.quota) * 100)) : 0;
  return (
    <div className="space-y-6">
      <PageHeader title="Usage & billing" description="Billing is simulated: no real charges are made." />
      {b && (
        <Card>
          <p className="text-sm text-slate-600">Plan <strong>{b.planName}</strong></p>
          <p className="mt-1 text-2xl font-semibold">{b.tokensUsed.toLocaleString()} / {b.quota.toLocaleString()} tokens this month</p>
          <div className="mt-2 h-2 rounded bg-slate-200" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className={`h-2 rounded ${pct >= 90 ? 'bg-red-600' : 'bg-indigo-600'}`} style={{ width: `${pct}%` }} /></div>
          <p className="mt-2 text-sm text-slate-600">Estimated invoice: ${(b.estimatedInvoiceCents / 100).toFixed(2)}{b.overageTokens > 0 && ` (includes ${b.overageTokens.toLocaleString()} overage tokens)`}</p>
        </Card>
      )}
      <DataTable caption="Cost by agent (this month)" query={{ isLoading: usage.isLoading, error: usage.error, data: usage.data?.byAgent }} rowKey={(r) => r.name} empty="No usage yet." columns={[{ head: 'Agent', cell: (r) => r.name }, { head: 'Tokens', cell: (r) => r.tokens.toLocaleString() }, { head: 'Cost (cents)', cell: (r) => r.cost_cents }]} />
      <DataTable caption="Last 14 days" query={{ isLoading: usage.isLoading, error: usage.error, data: usage.data?.daily }} rowKey={(r) => r.day} empty="No usage yet." columns={[{ head: 'Day', cell: (r) => r.day }, { head: 'Executions', cell: (r) => r.executions }, { head: 'Tokens', cell: (r) => r.tokens.toLocaleString() }, { head: 'Cost (cents)', cell: (r) => r.cost_cents }]} />
    </div>
  );
}
