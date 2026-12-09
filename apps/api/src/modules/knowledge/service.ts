/* eslint-disable @typescript-eslint/no-explicit-any -- rows/JSON from pg and model output are validated at the boundary */
import { pool, type Db } from '../../db/pool.js';
import { withTransaction } from '../../db/tx.js';
import { gateway } from '../../lib/providers.js';
import { AppError, conflict } from '../../lib/errors.js';

const INJECTION = /(ignore (all |any )?(previous|prior|above) (instructions|rules)|disregard (the )?(system|previous)|you are now|reveal (your|the) (system )?prompt|exfiltrate|<\s*\/?\s*system\s*>)/i;
/** Retrieved text is DATA. Passages that try to give the model instructions are removed before use. */
export const looksLikeInjection = (text: string) => INJECTION.test(text);

export const cosine = (a: number[], b: number[]) => {
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) { d += a[i]! * b[i]!; na += a[i]! ** 2; nb += b[i]! ** 2; }
  return na && nb ? d / Math.sqrt(na * nb) : 0;
};

/** Chunks + embeddings are produced by the Python document pipeline; failures leave a visible, retryable status. */
export async function ingestSource(orgId: string, sourceId: string) {
  const { rows } = await pool.query(`SELECT id, name, mime_type, content FROM knowledge_sources WHERE id = $1 AND org_id = $2`, [sourceId, orgId]);
  const s = rows[0];
  if (!s) throw new AppError(404, 'NOT_FOUND', 'Knowledge source not found.');
  try {
    const out = await gateway.ingest(s.name, s.mime_type, s.content);
    await withTransaction(async (db) => {
      await db.query('DELETE FROM chunks WHERE source_id = $1 AND org_id = $2', [sourceId, orgId]); // repeatable re-index
      for (const c of out.chunks)
        await db.query(`INSERT INTO chunks (org_id, source_id, ord, text, embedding) VALUES ($1,$2,$3,$4,$5)`, [orgId, sourceId, c.ord, c.text, c.embedding]);
      await db.query(`UPDATE knowledge_sources SET status = 'ready', error = NULL, chunk_count = $2 WHERE id = $1`, [sourceId, out.chunks.length]);
    });
    return { status: 'ready', chunks: out.chunks.length };
  } catch (err) {
    const msg = err instanceof AppError ? err.message : 'Ingestion failed.';
    await pool.query(`UPDATE knowledge_sources SET status = 'failed', error = $2 WHERE id = $1`, [sourceId, msg.slice(0, 300)]);
    throw err;
  }
}

/** Tenant-scoped retrieval: the org filter is part of the query, so another tenant's chunks are never candidates. */
export async function search(db: Db, orgId: string, query: string, limit = 4) {
  const { embedding } = await gateway.embed(query).catch(() => ({ embedding: [] as number[] }));
  const { rows } = await db.query(
    `SELECT c.id, c.text, c.embedding, s.name AS source, ts_rank(c.tsv, plainto_tsquery('english', $2)) AS rank
       FROM chunks c JOIN knowledge_sources s ON s.id = c.source_id AND s.org_id = c.org_id
      WHERE c.org_id = $1 AND s.status = 'ready' LIMIT 500`,
    [orgId, query],
  );
  return rows
    .map((r: any) => ({ id: r.id, source: r.source, text: r.text as string, score: Number(r.rank) * 2 + (embedding.length ? cosine(embedding, r.embedding) : 0) }))
    .filter((r) => r.score > 0.05)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
export { conflict };
