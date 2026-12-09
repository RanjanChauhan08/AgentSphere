'use client';

import { useState } from 'react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { ErrorLine } from '@/components/ui/ListPage';
import { useSession } from '@/components/providers/SessionContext';
import { useAction, useData } from '@/lib/queries';

interface Src { id: string; name: string; mime_type: string; status: string; chunk_count?: number; error?: string | null }
const inp = 'w-full rounded border border-slate-300 px-2 py-1 text-sm';

export default function Knowledge() {
  const { role } = useSession();
  const can = role === 'org_owner' || role === 'ai_builder';
  const list = useData<Src[]>('knowledge');
  const add = useAction<object>('POST');
  const [f, setF] = useState({ name: '', mimeType: 'text/plain', content: '' });
  return (
    <div className="space-y-6">
      <PageHeader title="Knowledge" description="Documents are validated, chunked and embedded. Retrieved text is treated as data, never as instructions." />
      {can && (
        <Card>
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); add.mutate({ path: 'knowledge', body: f }, { onSuccess: () => setF({ ...f, name: '', content: '' }) }); }}>
            <div className="flex gap-2"><input className={inp} placeholder="Document name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required aria-label="Document name" />
              <select className="rounded border border-slate-300 px-2 text-sm" value={f.mimeType} onChange={(e) => setF({ ...f, mimeType: e.target.value })} aria-label="Type"><option>text/plain</option><option>text/markdown</option><option>text/csv</option><option>application/json</option></select></div>
            <textarea className={inp} rows={4} placeholder="Paste document text" value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} required aria-label="Content" />
            <button className="rounded bg-indigo-600 px-3 py-1.5 text-sm text-white">Ingest</button><ErrorLine error={add.error} />
          </form>
        </Card>
      )}
      <DataTable caption="Sources" query={list} rowKey={(s) => s.id} empty="No documents yet." columns={[{ head: 'Name', cell: (s) => s.name }, { head: 'Type', cell: (s) => s.mime_type }, { head: 'Status', cell: (s) => s.status }, { head: 'Chunks', cell: (s) => s.chunk_count ?? '—' }]} />
    </div>
  );
}
