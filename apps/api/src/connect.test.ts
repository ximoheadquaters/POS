import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp, type AppDependencies } from './app.js';
import { isPublicSupabaseKey } from './auth/public-key.js';

const base = {
  database: { query: async () => ({ rows: [], rowCount: 0 }) },
  verifyToken: async () => ({ id: '', email: '' }),
  authActions: {},
} as unknown as AppDependencies;
const jwt = (role: string) => `x.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.x`;

describe('store connection', () => {
  it('tells the app how to sign in, without a login', async () => {
    const connection = {
      storeCode: 'bean-bar',
      supabaseUrl: 'https://abc.supabase.co',
      anonKey: 'public',
      version: '1',
    };
    const response = await request(createApp({ ...base, connection })).get('/api/v1/connect');
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual(connection);
  });

  it('is closed on a server without a store code', async () => {
    expect((await request(createApp(base)).get('/api/v1/connect')).status).toBe(503);
  });

  it('never treats a secret key as public', () => {
    expect(isPublicSupabaseKey(jwt('anon'))).toBe(true);
    expect(isPublicSupabaseKey('sb_publishable_abc')).toBe(true);
    for (const key of [jwt('service_role'), 'sb_secret_abc', '', 'nonsense'])
      expect(isPublicSupabaseKey(key)).toBe(false);
  });
});
