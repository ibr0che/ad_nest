import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { createSupabaseRepositories } from '../repositories/supabase';

/**
 * A stand-in for the Supabase client that records each query's calls and answers with no rows.
 * The other tests use in-memory fakes, so this pins what the real queries ask the database.
 */
function recordingClient() {
  const calls: Array<[string, ...unknown[]]> = [];
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'neq', 'in', 'order', 'limit', 'update', 'insert']) {
    builder[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return builder;
    };
  }
  builder.then = (resolve: (value: unknown) => void) => resolve({ data: [], error: null });
  const db = {
    from: (table: string) => {
      calls.push(['from', table]);
      return builder;
    },
  } as unknown as SupabaseClient;
  return { db, calls };
}

describe('the campaign plans repository (Supabase)', () => {
  it('lists every plan that is not discarded, with its request and Google campaign', async () => {
    // Seen 2026-11-29: the list returned drafts only, so proposed and created plans vanished
    // and the launch rule could not recognise a campaign AdNest created; and the columns
    // linking a plan to its request and campaign were never read back.
    const { db, calls } = recordingClient();
    await createSupabaseRepositories(db).campaignPlans.listByOrganization('org-1', 20);
    expect(calls).toContainEqual(['neq', 'status', 'discarded']);
    expect(calls).not.toContainEqual(['eq', 'status', 'draft']);
    const select = calls.find(([method]) => method === 'select')!;
    expect(String(select[1])).toMatch(/\bapproval_request_id\b/);
    expect(String(select[1])).toMatch(/\bgoogle_resource_name\b/);
  });
});
