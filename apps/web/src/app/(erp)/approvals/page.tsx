'use client';

import { PageHeader } from '@/components/layout/PageHeader';
import { DataTable } from '@/components/ui/DataTable';
import { ErrorLine } from '@/components/ui/ListPage';
import { useSession } from '@/components/providers/SessionContext';
import { useAction, useData } from '@/lib/queries';

interface Ap { id: string; tool_name: string; tool_input: unknown; status: string; agent_name: string; execution_input: string }

export default function Approvals() {
  const { role } = useSession();
  const q = useData<Ap[]>('approvals', { refetchInterval: 5000 });
  const decide = useAction<{ decision: string }>('POST');
  const can = role === 'org_owner' || role === 'workflow_operator';
  return (
    <div className="space-y-4">
      <PageHeader title="Approvals" description="Agents pause before consequential tools. Nothing runs until a person approves." />
      <DataTable caption="Approvals" query={q} rowKey={(a) => a.id} empty="Nothing to approve." columns={[
        { head: 'Agent', cell: (a) => a.agent_name }, { head: 'Wants to run', cell: (a) => <code>{a.tool_name}</code> }, { head: 'With input', cell: (a) => <code className="text-xs">{JSON.stringify(a.tool_input)}</code> },
        { head: 'Status', cell: (a) => a.status },
        { head: '', cell: (a) => a.status === 'pending' && can ? (<span className="space-x-3"><button className="text-green-700 underline" onClick={() => decide.mutate({ path: `approvals/${a.id}/decision`, body: { decision: 'approve' } })}>Approve</button><button className="text-red-700 underline" onClick={() => decide.mutate({ path: `approvals/${a.id}/decision`, body: { decision: 'reject' } })}>Reject</button></span>) : null },
      ]} />
      <ErrorLine error={decide.error} />
    </div>
  );
}
