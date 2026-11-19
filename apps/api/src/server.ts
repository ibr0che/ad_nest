import { createApp } from './app';
import { loadEnv } from './config/env';
import { createLogger } from './lib/logger';
import { createSupabaseAdmin } from './lib/supabase';
import { createSupabaseTokenVerifier } from './lib/tokenVerifier';
import { createSupabaseRepositories } from './repositories/supabase';

const env = loadEnv();
const logger = createLogger(env);

const app = createApp({
  env,
  logger,
  repos: createSupabaseRepositories(createSupabaseAdmin(env)),
  verifyToken: createSupabaseTokenVerifier(env.SUPABASE_URL),
});

const server = app.listen(env.PORT, () => {
  logger.info(`API listening on http://localhost:${env.PORT}/api/v1`);
});

function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  server.close(() => process.exit(0));
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
