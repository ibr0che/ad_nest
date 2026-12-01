import { beforeEach, describe, expect, it, vi } from 'vitest';

// The SDK is replaced: these tests check what AdNest asks Daytona for, never call it.
const calls = vi.hoisted(() => ({
  config: [] as unknown[],
  create: [] as unknown[][],
  deleted: [] as unknown[][],
  createError: null as Error | null,
}));

vi.mock('@daytona/sdk', () => {
  class DaytonaError extends Error {}
  const sandbox = {
    id: 'sbx-123',
    getWorkDir: async () => undefined,
    getUserHomeDir: async () => '/home/daytona',
    getSignedPreviewUrl: async (port: number, seconds: number) => ({
      url: `https://${port}-sbx-123.daytona.example/?s=${seconds}`,
      token: 't',
    }),
    process: {
      executeCommand: async () => ({ exitCode: 0, result: 'done' }),
      createSession: async () => undefined,
      executeSessionCommand: async () => ({ cmdId: '1' }),
    },
    fs: { uploadFiles: async () => undefined },
  };
  class Daytona {
    constructor(config: unknown) {
      calls.config.push(config);
    }
    get v0() {
      return {
        create: async (...args: unknown[]) => {
          calls.create.push(args);
          if (calls.createError) throw calls.createError;
          return sandbox;
        },
        delete: async (...args: unknown[]) => {
          calls.deleted.push(args);
        },
      };
    }
    async close() {}
  }
  return { Daytona, DaytonaError };
});

const { createSandboxProviderFromEnv } = await import('../lib/sandbox');

describe('Daytona provider', () => {
  beforeEach(() => {
    calls.config.length = 0;
    calls.create.length = 0;
    calls.deleted.length = 0;
    calls.createError = null;
  });

  it('is off without an API key', () => {
    expect(createSandboxProviderFromEnv({})).toBeNull();
  });

  it('creates private, self-deleting sandboxes with AdNest labels', async () => {
    const provider = createSandboxProviderFromEnv({
      DAYTONA_API_KEY: 'dtn_key',
      DAYTONA_TARGET: 'eu',
    })!;
    const sandbox = await provider.create({ labels: { app: 'adnest' }, maxMinutes: 15 });

    expect(calls.config).toEqual([{ apiKey: 'dtn_key' }]);
    expect(calls.create).toEqual([
      [
        {
          labels: { app: 'adnest' },
          public: false,
          ephemeral: true,
          autoStopInterval: 15,
          ttlMinutes: 15,
          target: 'eu',
        },
        { timeout: 90 },
      ],
    ]);
    expect(sandbox.id).toBe('sbx-123');
    expect(await sandbox.workDir()).toBe('/home/daytona');
    expect(await sandbox.run('ls')).toEqual({ exitCode: 0, output: 'done' });
    const link = await sandbox.preview(8080, 999_999);
    expect(link.url).toContain('s=86400');

    await sandbox.destroy();
    expect(calls.deleted).toHaveLength(1);
  });

  it('never puts the API key in an error message', async () => {
    calls.createError = new Error('request failed with key dtn_key: unauthorized');
    const provider = createSandboxProviderFromEnv({ DAYTONA_API_KEY: 'dtn_key' })!;

    const error = await provider.create({ labels: {}, maxMinutes: 15 }).catch((e: Error) => e);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).toBe('SandboxError');
    expect((error as Error).message).not.toContain('dtn_key');
    expect((error as Error).message).toContain('[redacted]');
  });
});
