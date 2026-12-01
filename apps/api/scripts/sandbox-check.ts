/**
 * Runs AdNest's sandbox preview check once from the command line, without the API or a sign-in:
 * creates a Daytona sandbox, runs a command, writes an index.html, starts a web server, fetches
 * the page through Daytona's preview address, and deletes the sandbox.
 *
 *   pnpm --filter @adnest/api sandbox:check              (deleted straight away)
 *   pnpm --filter @adnest/api sandbox:check -- --keep 300 (kept 5 minutes to open the address)
 *
 * Needs DAYTONA_API_KEY in apps/api/.env (DAYTONA_TARGET and SANDBOX_MAX_MINUTES optional).
 * Every run starts a real, billed sandbox. With --keep, stopping the script early (Ctrl+C)
 * deletes the sandbox; otherwise Daytona deletes it SANDBOX_MAX_MINUTES after creation.
 */
import pino from 'pino';
import { createSandboxProviderFromEnv } from '../src/lib/sandbox';
import { createSandboxService } from '../src/services/sandboxService';

const keepAt = process.argv.indexOf('--keep');
const keepSeconds = keepAt > 0 ? Number(process.argv[keepAt + 1]) : 0;
const maxMinutes = Number(process.env.SANDBOX_MAX_MINUTES?.trim() || 15);

const provider = createSandboxProviderFromEnv({
  DAYTONA_API_KEY: process.env.DAYTONA_API_KEY?.trim() || undefined,
  DAYTONA_TARGET: process.env.DAYTONA_TARGET?.trim() || undefined,
});
if (!provider) {
  console.error('DAYTONA_API_KEY is not set in apps/api/.env; nothing to check.');
  process.exit(1);
}
if (!Number.isInteger(maxMinutes) || maxMinutes < 5 || maxMinutes > 120) {
  console.error('SANDBOX_MAX_MINUTES must be a whole number from 5 to 120.');
  process.exit(1);
}

const sandboxes = createSandboxService(provider, {
  logger: pino({ level: 'info' }),
  maxMinutes,
});

const result = await sandboxes.previewCheck({ keep_seconds: keepSeconds });
console.log(JSON.stringify(result, null, 2));
console.log(
  result.ok ? '\nThe sandbox check passed.' : `\nThe sandbox check failed: ${result.error}`,
);

if (result.cleanup === 'scheduled') {
  console.log(
    `Open the preview_url above in a browser. The sandbox is deleted in ${keepSeconds} s.`,
  );
  const stop = () => void sandboxes.shutdown().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  // The hold's timer does not keep Node alive, so wait for it here.
  await new Promise((resolve) => setTimeout(resolve, keepSeconds * 1000 + 2000));
}
await sandboxes.shutdown();
process.exitCode = result.ok ? 0 : 1;
