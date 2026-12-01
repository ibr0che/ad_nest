import { randomUUID } from 'node:crypto';
import { Daytona, DaytonaError } from '@daytona/sdk';
import {
  SandboxError,
  type CommandResult,
  type PreviewLink,
  type Sandbox,
  type SandboxFile,
  type SandboxProvider,
  type SandboxSpec,
} from './types';

/**
 * Daytona (https://www.daytona.io), through `@daytona/sdk` 2.x. The only file in AdNest that
 * imports the SDK. Calls go through the SDK's `v0` namespace, which is what Daytona's
 * TypeScript reference documents (checked 2026-11-30); timeouts passed to the SDK are seconds,
 * intervals minutes.
 */

export type DaytonaSettings = {
  apiKey: string;
  /** Daytona region, e.g. `us` or `eu`. Not set: the organization's default. */
  target?: string;
};

/** Seconds Daytona may take to create and start a sandbox before AdNest gives up. */
const CREATE_TIMEOUT_SECONDS = 90;
/** Seconds Daytona may take to accept a delete. */
const DELETE_TIMEOUT_SECONDS = 60;

type DaytonaV0 = Daytona['v0'];
type DaytonaSandbox = Awaited<ReturnType<DaytonaV0['create']>>;

/** Wraps an SDK failure in a SandboxError whose message never contains the API key. */
function failure(step: string, error: unknown, apiKey: string): SandboxError {
  const detail =
    error instanceof DaytonaError || error instanceof Error ? error.message : String(error);
  const safe = detail.split(apiKey).join('[redacted]').slice(0, 300);
  return new SandboxError(`Daytona could not ${step}: ${safe}`, { cause: error });
}

const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

export function createDaytonaProvider(settings: DaytonaSettings): SandboxProvider {
  const root = new Daytona({ apiKey: settings.apiKey });
  const client: DaytonaV0 = root.v0;
  const wrap = (step: string, error: unknown) => failure(step, error, settings.apiKey);

  function handle(sandbox: DaytonaSandbox): Sandbox {
    return {
      id: sandbox.id,

      async workDir() {
        try {
          const dir = (await sandbox.getWorkDir()) ?? (await sandbox.getUserHomeDir());
          if (!dir) throw new Error('no working directory reported');
          return dir;
        } catch (error) {
          throw wrap('read the working directory', error);
        }
      },

      async run(command, options = {}): Promise<CommandResult> {
        try {
          const response = await sandbox.process.executeCommand(
            command,
            options.cwd,
            undefined,
            options.timeoutSeconds ?? 60,
          );
          return { exitCode: response.exitCode, output: response.result ?? '' };
        } catch (error) {
          throw wrap('run a command', error);
        }
      },

      async start(command, options = {}) {
        // A session keeps the process running after this call returns.
        const sessionId = `adnest-${randomUUID()}`;
        const line = options.cwd ? `cd ${shellQuote(options.cwd)} && ${command}` : command;
        try {
          await sandbox.process.createSession(sessionId);
          await sandbox.process.executeSessionCommand(
            sessionId,
            { command: line, runAsync: true },
            30,
          );
        } catch (error) {
          throw wrap('start a background command', error);
        }
      },

      async writeFiles(files: SandboxFile[]) {
        try {
          await sandbox.fs.uploadFiles(
            files.map((file) => ({
              source: typeof file.content === 'string' ? Buffer.from(file.content) : file.content,
              destination: file.path,
            })),
            60,
          );
        } catch (error) {
          throw wrap('write files', error);
        }
      },

      async preview(port, expiresInSeconds): Promise<PreviewLink> {
        try {
          // A signed address carries its token, so a browser can open it directly; Daytona
          // allows 1 s to 24 h.
          const seconds = Math.min(Math.max(Math.round(expiresInSeconds), 1), 86_400);
          const signed = await sandbox.getSignedPreviewUrl(port, seconds);
          return { url: signed.url, expiresAt: new Date(Date.now() + seconds * 1000) };
        } catch (error) {
          throw wrap('open a preview', error);
        }
      },

      async destroy() {
        try {
          await client.delete(sandbox, DELETE_TIMEOUT_SECONDS);
        } catch (error) {
          throw wrap('delete the sandbox', error);
        }
      },
    };
  }

  return {
    name: 'daytona',

    async create(spec: SandboxSpec) {
      try {
        const sandbox = await client.create(
          {
            labels: spec.labels,
            // Private: previews need a token (the signed address carries one).
            public: false,
            // Deleted as soon as it stops, and it stops after this long without activity.
            ephemeral: true,
            autoStopInterval: spec.maxMinutes,
            // Deleted this long after creation whatever its state: the backstop if AdNest
            // never deletes it.
            ttlMinutes: spec.maxMinutes,
            ...(settings.target ? { target: settings.target } : {}),
          },
          { timeout: CREATE_TIMEOUT_SECONDS },
        );
        return handle(sandbox);
      } catch (error) {
        throw wrap('create a sandbox', error);
      }
    },

    async close() {
      await root.close();
    },
  };
}
