import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { createLogger } from '../lib/logger';
import { createFakeRepos } from './helpers';

type Line = { level: number; msg: string } & Record<string, unknown>;

/** The real app with a logger that writes into an array instead of the terminal. */
function appWithLogs(level: 'info' | 'debug') {
  const lines: Line[] = [];
  const logger = createLogger(
    { NODE_ENV: 'development', LOG_LEVEL: level },
    { write: (text: string) => void lines.push(JSON.parse(text) as Line) },
  );
  const repos = createFakeRepos().repos;
  // Makes one route fail unexpectedly, to exercise the 500 path.
  repos.profiles.findById = async () => {
    throw new Error('database exploded');
  };
  const app = createApp({
    env: { NODE_ENV: 'development', CORS_ORIGIN: ['http://localhost:5173'] },
    logger,
    repos,
    verifyToken: async () => ({ userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }),
  });
  return { app, lines };
}

const WARN = 40;
const ERROR = 50;

describe('request logging', () => {
  it('says nothing about successful requests by default', async () => {
    const { app, lines } = appWithLogs('info');
    await request(app).get('/api/v1/health');
    await request(app).options('/api/v1/me').set('Origin', 'http://localhost:5173');
    expect(lines).toEqual([]);
  });

  it('logs a refused request as one short warning, without headers or query strings', async () => {
    const { app, lines } = appWithLogs('info');
    await request(app)
      .get('/api/v1/me?secret=do-not-log')
      .set('Cookie', 'session=do-not-log')
      .set('User-Agent', 'do-not-log');

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: WARN });
    expect(lines[0]!.msg).toMatch(/^GET \/api\/v1\/me 401 \d+ms$/);
    expect(JSON.stringify(lines)).not.toContain('do-not-log');
    expect(lines[0]).not.toHaveProperty('req');
    expect(lines[0]).not.toHaveProperty('res');
  });

  it('logs a server error once, with the cause', async () => {
    const { app, lines } = appWithLogs('info');
    const res = await request(app).get('/api/v1/me').set('Authorization', 'Bearer anything');

    expect(res.status).toBe(500);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: ERROR, msg: 'Unhandled error', path: '/api/v1/me' });
    expect(JSON.stringify(lines[0])).toContain('database exploded');
  });

  it('shows every request when LOG_LEVEL is debug', async () => {
    const { app, lines } = appWithLogs('debug');
    await request(app).get('/api/v1/health');
    expect(lines.map((line) => line.msg)).toEqual([
      expect.stringMatching(/^GET \/api\/v1\/health 200 \d+ms$/),
    ]);
  });
});
