// Test configuration. Separate database and Redis DB, so tests never touch development data.
export const GATEWAY_PORT = Number(process.env.TEST_GATEWAY_PORT ?? 18_200);
export const API_PORT = Number(process.env.TEST_API_PORT ?? 18_400);
export const SECRETS = {
  JWT_ACCESS_SECRET: 'test-access-secret-that-is-at-least-32-characters',
  SERVICE_TOKEN_SECRET: 'test-service-secret-that-is-at-least-32-characters',
  SECRETS_KEY: 'test-secrets-key-that-is-at-least-32-characters',
};
export const TEST_ENV = {
  NODE_ENV: 'test',
  APP_ENV: 'test',
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/agentsphere_test',
  REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/14',
  ...SECRETS,
  GATEWAY_URL: `http://127.0.0.1:${GATEWAY_PORT}`,
  PUBLIC_API_URL: `http://127.0.0.1:${API_PORT}`,
  PROVIDER_TIMEOUT_MS: '3000',
  LOG_LEVEL: 'silent',
  MFA_DEV_ECHO: 'true',
  LOGIN_RATE_LIMIT: '1000',
  FAULT_INJECTION: 'true',
  COST_CENTS_PER_1K: '50',
};
