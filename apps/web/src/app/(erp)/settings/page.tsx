'use client';

import { useState } from 'react';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { ErrorLine, ListPage } from '@/components/ui/ListPage';
import { PageHeader } from '@/components/layout/PageHeader';
import { useSession } from '@/components/providers/SessionContext';
import { formatDateTime } from '@/lib/format';
import { useAction, useData } from '@/lib/queries';

interface Key { id: string; name: string; key_prefix: string; scopes: string[]; revoked_at: string | null }
interface Sec { id: string; name: string; created_at: string }
interface Au { id: number; action: string; actor_email: string | null; created_at: string }

export default function Settings() {
  const { role } = useSession();
  const owner = role === 'org_owner';
  const keys = useData<Key[]>(owner ? 'api-keys' : null);
  const secrets = useData<Sec[]>(owner ? 'secrets' : null);
  const mk = useAction<object, { key: string }>('POST');
  const rv = useAction('DELETE');
  const ms = useAction<object>('POST');
  const [kn, setKn] = useState('');
  const [sn, setSn] = useState({ name: '', value: '' });
  const inp = 'rounded border border-slate-300 px-2 py-1 text-sm';
  return (
    <div className="space-y-6">
      <PageHeader title="API keys, secrets & audit" />
      {owner && (
        <>
          <Card>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); mk.mutate({ path: 'api-keys', body: { name: kn, scopes: ['executions:run', 'executions:read'] } }); setKn(''); }}><input className={inp} placeholder="Key name" value={kn} onChange={(e) => setKn(e.target.value)} required aria-label="Key name" /><button className="rounded bg-indigo-600 px-3 text-sm text-white">Create API key</button></form>
            {mk.data && <p className="mt-2 rounded bg-amber-50 p-2 text-sm">Copy now, shown once: <code>{mk.data.data.key}</code></p>}
          </Card>
          <DataTable caption="API keys" query={keys} rowKey={(k) => k.id} empty="No keys." columns={[{ head: 'Name', cell: (k) => k.name }, { head: 'Prefix', cell: (k) => k.key_prefix }, { head: 'Scopes', cell: (k) => k.scopes.join(', ') }, { head: '', cell: (k) => (k.revoked_at ? 'Revoked' : <button className="text-red-700 underline" onClick={() => rv.mutate({ path: `api-keys/${k.id}` })}>Revoke</button>) }]} />
          <Card>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); ms.mutate({ path: 'secrets', body: sn }); setSn({ name: '', value: '' }); }}><input className={inp} placeholder="NAME_IN_CAPS" value={sn.name} onChange={(e) => setSn({ ...sn, name: e.target.value })} required aria-label="Secret name" /><input className={inp} type="password" placeholder="Value (write-only)" value={sn.value} onChange={(e) => setSn({ ...sn, value: e.target.value })} required aria-label="Secret value" /><button className="rounded bg-slate-800 px-3 text-sm text-white">Store secret</button></form>
            <ErrorLine error={ms.error ?? mk.error ?? rv.error} />
          </Card>
          <DataTable caption="Secrets (values are never shown)" query={secrets} rowKey={(s) => s.id} empty="No secrets." columns={[{ head: 'Name', cell: (s) => s.name }, { head: 'Stored', cell: (s) => formatDateTime(s.created_at) }]} />
        </>
      )}
      <ListPage<Au> title="Audit trail" path="audit" empty="No events." columns={[{ head: 'When', cell: (a) => formatDateTime(a.created_at) }, { head: 'Who', cell: (a) => a.actor_email ?? 'system' }, { head: 'Action', cell: (a) => a.action }]} />
    </div>
  );
}
