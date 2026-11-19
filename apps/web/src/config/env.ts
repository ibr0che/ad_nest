import { validateWebEnv, type WebEnv } from './envSchema';

const result = validateWebEnv(import.meta.env);

if (!result.ok) {
  // main.tsx checks the environment before loading the app, so this is a last line of defence.
  throw new Error(`Invalid environment configuration: ${result.problems.join('; ')}`);
}

export const env: WebEnv = result.env;
