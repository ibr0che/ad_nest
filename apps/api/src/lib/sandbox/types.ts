/**
 * The contract every sandbox provider meets: a short-lived, isolated machine where AdNest can
 * write files, run commands and open a preview of a web page. Nothing outside `lib/sandbox`
 * knows which provider is behind it (today Daytona, in `daytona.ts`); a test enforces it.
 *
 * Sandboxes are for running generated code away from AdNest's own servers (for example a
 * landing page draft that needs building and previewing). They are never used for ordinary AI
 * calls, which stay in `lib/ai`.
 */

export type SandboxSpec = {
  /** Labels the provider stores with the sandbox, so AdNest's own sandboxes can be found. */
  labels: Record<string, string>;
  /**
   * The longest the sandbox may live, in minutes, counted from creation. The provider deletes it
   * then even if AdNest never does (a crash, a restart, a lost request).
   */
  maxMinutes: number;
};

export type CommandResult = {
  exitCode: number;
  /** What the command printed (standard output; the provider may include standard error). */
  output: string;
};

export type SandboxFile = {
  /** Absolute path inside the sandbox. */
  path: string;
  content: string | Buffer;
};

export type PreviewLink = {
  /**
   * An address a browser can open without extra headers. It carries an access token, so treat it
   * as a secret for its lifetime: return it to the person who asked, never log it.
   */
  url: string;
  expiresAt: Date;
};

export interface Sandbox {
  readonly id: string;
  /** The sandbox user's working directory (absolute). */
  workDir(): Promise<string>;
  /** Runs a command and waits for it to finish, at most `timeoutSeconds`. */
  run(command: string, options?: { cwd?: string; timeoutSeconds?: number }): Promise<CommandResult>;
  /** Starts a long-running command (such as a web server) in the background and returns. */
  start(command: string, options?: { cwd?: string }): Promise<void>;
  /** Writes files, replacing any that exist. Parent folders must exist. */
  writeFiles(files: SandboxFile[]): Promise<void>;
  /** A browser address for a port inside the sandbox, valid for `expiresInSeconds`. */
  preview(port: number, expiresInSeconds: number): Promise<PreviewLink>;
  /** Deletes the sandbox and everything in it. */
  destroy(): Promise<void>;
}

export interface SandboxProvider {
  /** For logs, e.g. `daytona`. */
  readonly name: string;
  create(spec: SandboxSpec): Promise<Sandbox>;
  /** Closes the provider's connections (on shutdown). */
  close(): Promise<void>;
}

/** A sandbox step failed. The message is safe to log and to show an admin (no secrets). */
export class SandboxError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SandboxError';
  }
}
