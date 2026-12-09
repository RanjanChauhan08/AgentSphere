/**
 * Client for the Python gateway (services/gateway): model completions with provider fallback, and the
 * document pipeline. Every call has a hard timeout; reads are retried, a completion is retried only
 * because the gateway itself is idempotent per request id. Provider errors become safe AppErrors.
 */
import { env } from '../config/env.js';
import { AppError } from './errors.js';
import { fetchWithRetry } from './http-client.js';
import { providerCalls } from './metrics.js';
import { signServiceToken } from './service-token.js';

async function post<T>(path: string, body: unknown, timeoutMs = env.PROVIDER_TIMEOUT_MS): Promise<T> {
  try {
    const res = await fetchWithRetry(
      `${env.GATEWAY_URL}${path}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await signServiceToken('agentsphere-api')}` }, body: JSON.stringify(body) },
      { timeoutMs, retries: 1, baseDelayMs: 150 },
    );
    providerCalls.inc({ target: 'gateway', outcome: 'ok' });
    return (await res.json()) as T;
  } catch (err) {
    providerCalls.inc({ target: 'gateway', outcome: 'error' });
    const status = (err as { status?: number }).status;
    if (status === 422) throw new AppError(422, 'GATEWAY_REJECTED', 'The request was rejected by the gateway.');
    throw new AppError(503, 'GATEWAY_UNAVAILABLE', 'The model gateway is unavailable. Please retry later.');
  }
}

export interface Completion { text: string; provider: string; model: string; promptTokens: number; completionTokens: number; fellBack: boolean }
export interface Msg { role: 'system' | 'user' | 'assistant' | 'tool'; content: string }

export const gateway = {
  complete: (requestId: string, messages: Msg[], model: string) =>
    post<Completion>('/v1/complete', { requestId, messages, model }, env.AI_TIMEOUT_MS),
  ingest: (name: string, mimeType: string, content: string) =>
    post<{ chunks: { ord: number; text: string; embedding: number[] }[]; contentHash: string }>('/v1/ingest', { name, mimeType, content }),
  embed: (text: string) => post<{ embedding: number[] }>('/v1/embed', { text }),
};
