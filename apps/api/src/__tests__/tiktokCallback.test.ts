import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createTestContext } from './helpers';

const CALLBACK = '/api/v1/connections/tiktok/callback';
const BACK = 'http://localhost:5173/settings/connections?tiktok=not_available';

describe('the TikTok redirect address', () => {
  it('answers without a sign-in and sends the browser to Connections', async () => {
    const ctx = await createTestContext();
    const res = await request(ctx.app).get(CALLBACK);
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe(BACK);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('passes nothing it was sent on, and stores and records nothing', async () => {
    const ctx = await createTestContext();
    const res = await request(ctx.app)
      .get(CALLBACK)
      .query({ auth_code: 'secret-code', code: 'secret-code', state: 'anything' });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe(BACK);
    expect(res.headers.location).not.toContain('secret-code');
    expect(ctx.connections).toHaveLength(0);
    expect(ctx.auditEntries).toHaveLength(0);
  });
});
