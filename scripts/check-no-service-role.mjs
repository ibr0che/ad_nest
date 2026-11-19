#!/usr/bin/env node
/**
 * Build guard: the Supabase service-role key must never reach the frontend.
 *
 *   --source  Scans apps/web source and env files BEFORE the build for any
 *             reference to the service-role key.
 *   --bundle  Scans the built files in apps/web/dist AFTER the build for the key's
 *             name, a privileged Supabase key of either format, or the actual key
 *             value from apps/api/.env or the environment.
 *
 * Exits with code 1 and a list of findings if anything is found. Both modes run
 * as part of `pnpm --filter @adnest/web build`.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'apps', 'web');

// Built from pieces so this file never contains the strings it searches for.
const KEY_NAME = ['SERVICE', 'ROLE'].join('_');
const NAME_PATTERN = new RegExp(`${KEY_NAME}(_KEY)?`, 'i');
const SECRET_KEY_PATTERN = new RegExp(`${['sb', 'secret'].join('_')}_[A-Za-z0-9_-]{8,}`);
const JWT_PATTERN = /eyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g;
const PRIVILEGED_ROLE = KEY_NAME.toLowerCase();

const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.html',
  '.css',
  '.map',
  '.txt',
  '.svg',
]);
const SKIP_DIRS = new Set(['node_modules', 'dist', '.vite', 'coverage']);

function walk(dir, files = []) {
  if (!existsSync(dir)) return files;
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, files);
    else files.push(full);
  }
  return files;
}

const isEnvFile = (file) => path.basename(file).startsWith('.env');
const isText = (file) => TEXT_EXTENSIONS.has(path.extname(file)) || isEnvFile(file);
const relative = (file) => path.relative(ROOT, file).replaceAll('\\', '/');

/** True if a JWT-shaped string carries the privileged role claim. */
function isPrivilegedJwt(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return payload.role === PRIVILEGED_ROLE;
  } catch {
    return false;
  }
}

/** Reads the real key (if one is configured) so the bundle can be checked for its exact value. */
function readConfiguredKey() {
  const name = `SUPABASE_${KEY_NAME}_KEY`;
  const fromProcess = process.env[name];
  if (fromProcess) return fromProcess;

  const envFile = path.join(ROOT, 'apps', 'api', '.env');
  if (!existsSync(envFile)) return null;
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = line.match(new RegExp(`^\\s*${name}\\s*=\\s*(.*)$`));
    if (match) return match[1].trim().replace(/^["']|["']$/g, '') || null;
  }
  return null;
}

function scanSource() {
  const findings = [];
  const files = [
    ...walk(path.join(WEB, 'src')),
    ...readdirSync(WEB)
      .map((entry) => path.join(WEB, entry))
      .filter((file) => statSync(file).isFile()),
  ].filter(isText);

  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, index) => {
      // A value-less placeholder comment in .env.example is the only allowed mention.
      if (
        NAME_PATTERN.test(line) &&
        !(path.basename(file) === '.env.example' && line.trim().startsWith('#'))
      ) {
        findings.push(`${relative(file)}:${index + 1} references the service-role key`);
      }
      if (SECRET_KEY_PATTERN.test(line)) {
        findings.push(`${relative(file)}:${index + 1} contains a Supabase secret key`);
      }
      for (const token of line.match(JWT_PATTERN) ?? []) {
        if (isPrivilegedJwt(token)) {
          findings.push(`${relative(file)}:${index + 1} contains a service-role JWT`);
        }
      }
    });
  }
  return findings;
}

function scanBundle() {
  const dist = path.join(WEB, 'dist');
  if (!existsSync(dist)) {
    return ['apps/web/dist does not exist. Run the build before the bundle check.'];
  }

  const findings = [];
  const configuredKey = readConfiguredKey();
  const envVarName = new RegExp(`SUPABASE_${KEY_NAME}`);

  for (const file of walk(dist).filter(isText)) {
    const content = readFileSync(file, 'utf8');
    if (envVarName.test(content)) {
      findings.push(`${relative(file)} references the service-role key by name`);
    }
    if (SECRET_KEY_PATTERN.test(content)) {
      findings.push(`${relative(file)} contains a Supabase secret key`);
    }
    if ((content.match(JWT_PATTERN) ?? []).some(isPrivilegedJwt)) {
      findings.push(`${relative(file)} contains a service-role JWT`);
    }
    if (configuredKey && configuredKey.length >= 16 && content.includes(configuredKey)) {
      findings.push(`${relative(file)} contains the configured service-role key value`);
    }
  }
  return findings;
}

const mode = process.argv[2];
if (mode !== '--source' && mode !== '--bundle') {
  console.error('Usage: check-no-service-role.mjs --source | --bundle');
  process.exit(2);
}

const findings = mode === '--source' ? scanSource() : scanBundle();

if (findings.length > 0) {
  console.error(`\nBUILD BLOCKED: the service-role key must never be in the frontend (${mode}).\n`);
  for (const finding of findings) console.error(`  - ${finding}`);
  console.error(
    '\nThe service-role key bypasses Row Level Security. It belongs only in apps/api/.env.\n',
  );
  process.exit(1);
}

console.log(`Service-role check passed (${mode.slice(2)}).`);
