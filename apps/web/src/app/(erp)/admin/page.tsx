'use client';

import { DataTable } from '@/components/ui/DataTable';
import { ErrorLine } from '@/components/ui/ListPage';
import { PageHeader } from '@/components/layout/PageHeader';
import { useAction, useData } from '@/lib/queries';

interface Org { id: string; name: string; slug: string; plan_code: string; status: string; users: number; tokens_this_month: number }

export default function Admin() {
  const q = useData<Org[]>('orgs');
  const patch = useAction<{ status: string }>('PATCH');
  return (
    <div className="space-y-4">
      <PageHeader title="Tenants" description="Platform admins manage tenants and plans only; tenant data (agents, knowledge, executions) is not visible here." />
      <DataTable caption="Tenants" query={q} rowKey={(o) => o.id} empty="No tenants." columns={[
        { head: 'Name', cell: (o) => o.name }, { head: 'Plan', cell: (o) => o.plan_code }, { head: 'Users', cell: (o) => o.users }, { head: 'Tokens (month)', cell: (o) => o.tokens_this_month.toLocaleString() }, { head: 'Status', cell: (o) => o.status },
        { head: '', cell: (o) => <button className="text-indigo-700 underline" onClick={() => patch.mutate({ path: `orgs/${o.id}`, body: { status: o.status === 'active' ? 'suspended' : 'active' } })}>{o.status === 'active' ? 'Suspend' : 'Reactivate'}</button> },
      ]} />
      <ErrorLine error={patch.error} />
    </div>
  );
}
