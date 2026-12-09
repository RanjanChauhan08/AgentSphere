'use client';

import { useState } from 'react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/Card';
import { ErrorLine, ListPage } from '@/components/ui/ListPage';
import { useSession } from '@/components/providers/SessionContext';
import { formatDateTime } from '@/lib/format';
import { useAction, useData } from '@/lib/queries';

interface Agent { id: string; name: string }
interface Exec { id: string; status: string; input: string; agent_name: string; tokens_used: number; cost_cents: string; created_at: string }
interface Step { seq: number; kind: string; name: string; status: string; tokens: number; output: unknown }
interface Detail extends Exec { answer: string | null; error: string | null; steps: Step[]; approval: { id: string; tool_name: string } | null }
const color: Record<string, string> = { completed: 'text-green-700', failed: 'text-red-700', awaiting_approval: 'text-amber-700', rejected: 'text-red-700' };

export default function Executions() {
  const { role } = useSession();
  const canRun = role === 'org_owner' || role === 'workflow_operator';
  const agents = useData<Agent[]>('agents');
  const run = useAction<object>('POST', { idempotent: true });
  const cancel = useAction('POST');
  const [agentId, setAgentId] = useState('');
  const [input, setInput] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const detail = useData<Detail>(sel ? `executions/${sel}` : null, { refetchInterval: 3000 });
  return (
    <div className="space-y-6">
      {canRun && (
        <Card>
          <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); run.mutate({ path: 'executions', body: { agentId: agentId || agents.data?.[0]?.id, input } }, { onSuccess: (r) => setSel((r as { data: { id: string } }).data.id) }); }}>
            <select className="rounded border border-slate-300 px-2 py-1 text-sm" value={agentId} onChange={(e) => setAgentId(e.target.value)} aria-label="Agent">{agents.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
            <input className="min-w-64 flex-1 rounded border border-slate-300 px-2 py-1 text-sm" placeholder="Ask the agent…" value={input} onChange={(e) => setInput(e.target.value)} required aria-label="Input" />
            <button className="rounded bg-indigo-600 px-3 py-1.5 text-sm text-white">Run</button>
          </form>
          <ErrorLine error={run.error} />
        </Card>
      )}
      <ListPage<Exec> title="Executions" path="executions" empty="No executions yet." columns={[
        { head: 'When', cell: (e) => formatDateTime(e.created_at) }, { head: 'Agent', cell: (e) => e.agent_name },
        { head: 'Input', cell: (e) => <button className="max-w-xs truncate text-indigo-700 underline" onClick={() => setSel(e.id)}>{e.input}</button> },
        { head: 'Status', cell: (e) => <span className={color[e.status]}>{e.status.replace('_', ' ')}</span> }, { head: 'Tokens', cell: (e) => e.tokens_used }, { head: 'Cost (¢)', cell: (e) => Number(e.cost_cents).toFixed(2) },
      ]} />
      {detail.data && (
        <Card>
          <h2 className="font-semibold">Trace <span className={color[detail.data.status]}>({detail.data.status.replace('_', ' ')})</span></h2>
          {detail.data.answer && <p className="mt-2 rounded bg-green-50 p-2 text-sm">{detail.data.answer}</p>}
          {detail.data.error && <p role="alert" className="mt-2 rounded bg-red-50 p-2 text-sm text-red-800">{detail.data.error}</p>}
          <ol className="mt-3 space-y-1 text-sm">{detail.data.steps.map((s) => <li key={s.seq}>#{s.seq} {s.kind}: <b>{s.name}</b> · {s.status} · {s.tokens} tokens</li>)}</ol>
          {detail.data.approval && <p className="mt-2 text-sm text-amber-800">Waiting for approval of <b>{detail.data.approval.tool_name}</b> (see Approvals).</p>}
          {canRun && ['executing', 'awaiting_approval'].includes(detail.data.status) && <button className="mt-2 text-sm text-red-700 underline" onClick={() => cancel.mutate({ path: `executions/${sel}/cancel` })}>Cancel run</button>}
        </Card>
      )}
    </div>
  );
}
