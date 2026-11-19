/**
 * Seeds one admin user and one test organization with one customer user.
 * Safe to run more than once: existing rows are reused, not duplicated.
 *
 *   pnpm db:seed
 *
 * Reads apps/api/.env. Uses the service role key, so it must only run on a trusted machine.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Role } from '@adnest/shared';
import { createSupabaseAdmin } from '../src/lib/supabase';

const ORG_NAME = 'Test Organization';

const seedEnvSchema = z.object({
  SUPABASE_URL: z.url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  SEED_ADMIN_EMAIL: z.email().default('admin@adnest.test'),
  SEED_ADMIN_PASSWORD: z.string().min(8, 'must be at least 8 characters'),
  SEED_CUSTOMER_EMAIL: z.email().default('customer@adnest.test'),
  SEED_CUSTOMER_PASSWORD: z.string().min(8, 'must be at least 8 characters'),
});

function loadSeedEnv() {
  // Treat empty strings (as left in .env.example) the same as unset.
  const source = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ''));
  const result = seedEnvSchema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map((issue) => {
      const name = issue.path.join('.');
      return source[name] === undefined ? `  - ${name} is missing` : `  - ${name} ${issue.message}`;
    });
    console.error(`\nCannot seed. Fix these in apps/api/.env:\n${lines.join('\n')}\n`);
    process.exit(1);
  }
  return result.data;
}

function check<T>(step: string, result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(`${step}: ${result.error.message}`);
  return result.data;
}

async function ensureOrganization(db: SupabaseClient): Promise<string> {
  const existing = check(
    'find organization',
    await db.from('organizations').select('id').eq('name', ORG_NAME).limit(1).maybeSingle(),
  ) as { id: string } | null;
  if (existing) {
    console.log(`= organization "${ORG_NAME}" already exists`);
    return existing.id;
  }

  const created = check(
    'create organization',
    await db.from('organizations').insert({ name: ORG_NAME }).select('id').single(),
  ) as { id: string };
  console.log(`+ organization "${ORG_NAME}" created`);
  return created.id;
}

async function ensureUser(
  db: SupabaseClient,
  user: {
    email: string;
    password: string;
    fullName: string;
    role: Role;
    organizationId: string | null;
  },
): Promise<void> {
  const existing = check(
    'find profile',
    await db.from('profiles').select('id').eq('email', user.email).limit(1).maybeSingle(),
  ) as { id: string } | null;

  let id = existing?.id;
  if (id) {
    console.log(`= user ${user.email} already exists (password left unchanged)`);
  } else {
    const { data, error } = await db.auth.admin.createUser({
      email: user.email,
      password: user.password,
      email_confirm: true,
      user_metadata: { full_name: user.fullName },
      // Read by the on_auth_user_created trigger to place the user in an organization.
      app_metadata: user.organizationId ? { organization_id: user.organizationId } : {},
    });
    if (error) throw new Error(`create user ${user.email}: ${error.message}`);
    id = data.user.id;
    console.log(`+ user ${user.email} created`);
  }

  // The trigger always creates customers; set the intended role and organization explicitly.
  check(
    'update profile',
    await db
      .from('profiles')
      .update({ role: user.role, organization_id: user.organizationId })
      .eq('id', id)
      .select('id')
      .single(),
  );
}

async function main() {
  const env = loadSeedEnv();
  const db = createSupabaseAdmin(env);

  const organizationId = await ensureOrganization(db);
  await ensureUser(db, {
    email: env.SEED_ADMIN_EMAIL,
    password: env.SEED_ADMIN_PASSWORD,
    fullName: 'Admin User',
    role: 'admin',
    organizationId: null,
  });
  await ensureUser(db, {
    email: env.SEED_CUSTOMER_EMAIL,
    password: env.SEED_CUSTOMER_PASSWORD,
    fullName: 'Test Customer',
    role: 'customer',
    organizationId,
  });

  console.log('\nSeed complete. Sign in with the emails above and the SEED_*_PASSWORD values.');
}

main().catch((error: unknown) => {
  console.error(`\nSeed failed: ${error instanceof Error ? error.message : String(error)}`);
  console.error('Have the migrations been applied? Run `pnpm db:migrate` first.\n');
  process.exit(1);
});
