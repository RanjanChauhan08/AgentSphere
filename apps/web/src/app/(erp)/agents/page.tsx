'use client';

import { useState } from 'react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { ErrorLine } from '@/components/ui/ListPage';
import { useSession } from '@/components/providers/SessionContext';
import { useAction, useData } from '@/lib/queries';

interface Agent { id: string; name: string; status: string; active_prompt_version: number; max_steps: number; max_cost_cents: number; tools: string[] }
interface Detail extends Omit<Agent, 'tools'> { prompts: { version: number; system_prompt: string; change_note: string | null }[]; tools: { id: string; name: string }[] }
interface Tool { id: string; name: string; consequential: boolean }
const inp = 'w-full rounded border border-slate-300 px-2 py-1 text-sm';

export default function Agents() {
  const { role } = useSession();
  const canManage = role === 'org_owner' || role === 'ai_builder';
  const agents = useData<Agent[]>('agents');
  const tools = useData<Tool[]>('tools');
  const create = useAction<object>('POST');
  const [sel, setSel] = useState<string | null>(null);
  const detail = useData<Detail>(sel ? `agents/${sel}` : null);
  const [f, setF] = useState({ name: '', systemPrompt: 'You are a helpful assistant. Answer only from the knowledge base.', maxSteps: 6, maxCostCents: 50 });
  const [np, setNp] = useState('');
  const newVersion = useAction<object>('POST');
  const activate = useAction('POST');
  const setTools = useAction<{ toolIds: string[] }>('PUT');
  const allowed = new Set(detail.data?.tools.map((t) => t.id));
  return (
    <div className="space-y-6">
      <PageHeader title="Agents" description="Prompts are versioned and immutable; a new version only goes live when you activate it." />
      {canManage && (
        <Card>
          <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); create.mutate({ path: 'agents', body: f }); }}>
            <input className={inp} placeholder="Agent name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} aria-label="Agent name" />
            <div className="flex gap-2"><input className={inp} type="number" min={1} max={12} value={f.maxSteps} onChange={(e) => setF({ ...f, maxSteps: +e.target.value })} aria-label="Max steps" /><input className={inp} type="number" min={1} value={f.maxCostCents} onChange={(e) => setF({ ...f, maxCostCents: +e.target.value })} aria-label="Max cost in cents" /></div>
            <textarea className={`${inp} sm:col-span-2`} rows={3} value={f.systemPrompt} onChange={(e) => setF({ ...f, systemPrompt: e.target.value })} aria-label="System prompt" />
            <button className="w-fit rounded bg-indigo-600 px-3 py-1.5 text-sm text-white">Create agent</button>
            <ErrorLine error={create.error} />
          </form>
        </Card>
      )}
      <DataTable caption="Agents" query={agents} rowKey={(a) => a.id} empty="No agents yet." columns={[
        { head: 'Name', cell: (a) => <button className="text-indigo-700 underline" onClick={() => setSel(a.id)}>{a.name}</button> },
        { head: 'Live prompt', cell: (a) => `v${a.active_prompt_version}` }, { head: 'Limits', cell: (a) => `${a.max_steps} steps, ${a.max_cost_cents}¢` }, { head: 'Tools', cell: (a) => a.tools.join(', ') || '—' },
      ]} />
      {detail.data && (
        <Card>
          <h2 className="font-semibold">{detail.data.name}: prompt versions</h2>
          <ul className="mt-2 space-y-2 text-sm">
            {detail.data.prompts.map((p) => (
              <li key={p.version} className="rounded border border-slate-200 p-2">
                <div className="flex justify-between"><span>v{p.version} {p.version === detail.data!.active_prompt_version && <b className="text-green-700">(live)</b>} {p.change_note && `· ${p.change_note}`}</span>
                  {canManage && p.version !== detail.data!.active_prompt_version && <button className="text-indigo-700 underline" onClick={() => activate.mutate({ path: `agents/${sel}/prompts/${p.version}/activate` })}>Activate</button>}</div>
                <p className="mt-1 whitespace-pre-wrap text-slate-600">{p.system_prompt}</p>
              </li>
            ))}
          </ul>
          {canManage && (
            <>
              <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); newVersion.mutate({ path: `agents/${sel}/prompts`, body: { systemPrompt: np, changeNote: 'Edited in UI' } }); setNp(''); }}>
                <input className={inp} placeholder="New prompt version…" value={np} onChange={(e) => setNp(e.target.value)} minLength={5} required aria-label="New prompt" /><button className="rounded bg-slate-800 px-3 text-sm text-white">Save version</button>
              </form>
              <fieldset className="mt-3 text-sm"><legend className="font-medium">Tool allowlist</legend>
                {tools.data?.map((t) => (
                  <label key={t.id} className="mr-4 inline-flex items-center gap-1"><input type="checkbox" checked={allowed.has(t.id)} onChange={(e) => { const next = new Set(allowed); e.target.checked ? next.add(t.id) : next.delete(t.id); setTools.mutate({ path: `agents/${sel}/tools`, body: { toolIds: [...next] } }); }} />{t.name}{t.consequential && ' (needs approval)'}</label>
                ))}
              </fieldset>
            </>
          )}
          <ErrorLine error={newVersion.error ?? activate.error ?? setTools.error} />
        </Card>
      )}
    </div>
  );
}
