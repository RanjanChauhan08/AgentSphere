import request from 'supertest';
import { createApp } from '../src/app.js';

export const app = createApp();
const tokens = new Map<string, string>();

/** Logs in once per account (completing MFA with the dev-echoed code) and returns a request builder. */
export async function as(email: string) {
  if (!tokens.has(email)) {
    const login = await request(app).post('/api/v1/auth/login').send({ email, password: 'Password123!' });
    let data = login.body.data;
    if (data.mfaRequired) {
      const v = await request(app).post('/api/v1/auth/mfa/verify').send({ challengeId: data.challengeId, code: data.devCode });
      data = v.body.data;
    }
    tokens.set(email, data.accessToken);
  }
  const t = tokens.get(email)!;
  const h = (r: request.Test) => r.set('Authorization', `Bearer ${t}`);
  return {
    get: (p: string) => h(request(app).get(`/api/v1${p}`)),
    post: (p: string, body: object = {}) => h(request(app).post(`/api/v1${p}`).send(body)),
    put: (p: string, body: object = {}) => h(request(app).put(`/api/v1${p}`).send(body)),
    patch: (p: string, body: object = {}) => h(request(app).patch(`/api/v1${p}`).send(body)),
    del: (p: string) => h(request(app).delete(`/api/v1${p}`)),
  };
}

export const OWNER = 'owner@acme.test', BUILDER = 'builder@acme.test', OPERATOR = 'operator@acme.test', AUDITOR = 'auditor@acme.test';
export const GOWNER = 'owner@globex.test', GBUILDER = 'builder@globex.test', PLATFORM = 'platform@agentsphere.test';

export async function agentIdOf(email: string, name: string): Promise<string> {
  const r = await (await as(email)).get('/agents');
  return r.body.data.find((a: { name: string }) => a.name === name).id;
}
