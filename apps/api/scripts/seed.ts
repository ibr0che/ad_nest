/**
 * Seeds the first admin user. Customers register themselves at /signup, but an
 * admin can only be created here or promoted by another admin.
 * Safe to run more than once: an existing admin is reused, not duplicated.
 *
 *   pnpm db:seed
 *
 * Reads apps/api/.env. Uses the service role key, so it must only run on a trusted machine.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { createSupabaseAdmin } from '../src/lib/supabase';

const seedEnvSchema = z.object({
  SUPABASE_URL: z.url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  SEED_ADMIN_EMAIL: z.email().default('admin@adnest.test'),
  SEED_ADMIN_PASSWORD: z.string().min(8, 'must be at least 8 characters'),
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

async function ensureAdmin(
  db: SupabaseClient,
  admin: { email: string; password: string },
): Promise<void> {
  const existing = check(
    'find profile',
    await db.from('profiles').select('id').eq('email', admin.email).limit(1).maybeSingle(),
  ) as { id: string } | null;

  let id = existing?.id;
  if (id) {
    console.log(`= user ${admin.email} already exists (password left unchanged)`);
  } else {
    // No organization_name in the metadata, so the sign-up trigger creates no organization.
    const { data, error } = await db.auth.admin.createUser({
      email: admin.email,
      password: admin.password,
      email_confirm: true,
      user_metadata: { full_name: 'Admin User' },
    });
    if (error) throw new Error(`create user ${admin.email}: ${error.message}`);
    id = data.user.id;
    console.log(`+ user ${admin.email} created`);
  }

  // The trigger always creates customers; promote explicitly. Admins belong to no organization.
  check(
    'update profile',
    await db
      .from('profiles')
      .update({ role: 'admin', organization_id: null })
      .eq('id', id)
      .select('id')
      .single(),
  );
}

async function main() {
  const env = loadSeedEnv();
  const db = createSupabaseAdmin(env);

  await ensureAdmin(db, { email: env.SEED_ADMIN_EMAIL, password: env.SEED_ADMIN_PASSWORD });

  console.log(
    `
Seed complete. Sign in as ${env.SEED_ADMIN_EMAIL} with the SEED_ADMIN_PASSWORD value.`,
  );
}

main().catch((error: unknown) => {
  console.error(`\nSeed failed: ${error instanceof Error ? error.message : String(error)}`);
  console.error('Have the migrations been applied? Run `pnpm db:migrate` first.\n');
  process.exit(1);
});
