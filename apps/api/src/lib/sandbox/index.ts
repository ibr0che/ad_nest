import { createDaytonaProvider } from './daytona';
import type { SandboxProvider } from './types';

export * from './types';

/**
 * The sandbox provider, when one is configured: Daytona with `DAYTONA_API_KEY`. Import sandbox
 * code only from here (`lib/sandbox`); nothing outside this folder imports a provider or its
 * SDK (a test enforces it).
 */
export function createSandboxProviderFromEnv(env: {
  DAYTONA_API_KEY?: string;
  DAYTONA_TARGET?: string;
}): SandboxProvider | null {
  if (!env.DAYTONA_API_KEY) return null;
  return createDaytonaProvider({ apiKey: env.DAYTONA_API_KEY, target: env.DAYTONA_TARGET });
}
