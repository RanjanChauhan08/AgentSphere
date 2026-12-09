import client from 'prom-client';

export const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry });

export const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status'] as const,
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [registry],
});

export const jobsProcessed = new client.Counter({
  name: 'jobs_processed_total',
  help: 'Background jobs processed, by queue and outcome',
  labelNames: ['queue', 'outcome'] as const,
  registers: [registry],
});

export const postings = new client.Counter({
  name: 'enterprisex_postings_total',
  help: 'Ledger postings by source and outcome (posted, duplicate, rejected)',
  labelNames: ['source', 'outcome'] as const,
  registers: [registry],
});

export const workflowOutcomes = new client.Counter({
  name: 'enterprisex_workflows_total',
  help: 'Cross-module workflow runs by kind and outcome (completed, compensated, failed)',
  labelNames: ['kind', 'outcome'] as const,
  registers: [registry],
});

export const webhookEvents = new client.Counter({
  name: 'enterprisex_webhook_events_total',
  help: 'Provider webhooks by provider and outcome (applied, duplicate, ignored, rejected, failed)',
  labelNames: ['provider', 'outcome'] as const,
  registers: [registry],
});

export const providerCalls = new client.Counter({
  name: 'enterprisex_provider_calls_total',
  help: 'Outbound calls to sandbox providers and internal services by target and outcome',
  labelNames: ['target', 'outcome'] as const,
  registers: [registry],
});

export const aiRequests = new client.Counter({
  name: 'enterprisex_ai_requests_total',
  help: 'AI assistant/agent requests by kind and outcome (ok, refused, degraded, error, rate_limited)',
  labelNames: ['kind', 'outcome'] as const,
  registers: [registry],
});

export const aiLatency = new client.Histogram({
  name: 'enterprisex_ai_latency_seconds',
  help: 'AI request latency',
  labelNames: ['kind'] as const,
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20],
  registers: [registry],
});

export const aiTokens = new client.Counter({
  name: 'enterprisex_ai_tokens_total',
  help: 'Tokens used by the AI service, by direction (input, output)',
  labelNames: ['direction'] as const,
  registers: [registry],
});

export const notificationLag = new client.Histogram({
  name: 'enterprisex_notification_delivery_seconds',
  help: 'Seconds from an email being queued to being sent',
  buckets: [1, 5, 15, 60, 300, 900, 3600],
  registers: [registry],
});
