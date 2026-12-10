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
  for (const method of [
    'select',
    'eq',
    'neq',
    'gt',
    'gte',
    'is',
    'in',
    'order',
    'limit',
    'range',
    'single',
    'maybeSingle',
    'update',
    'insert',
    'upsert',
    'delete',
    'lt',
  ]) {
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

describe('the jobs repository (Supabase)', () => {
  it('moves only a job that is not retrying and is due after the given time, never later', async () => {
    const { db, calls } = recordingClient();
    const jobs = createSupabaseRepositories(db).jobs;
    await jobs.ensure('google_ads.sync', 'org-1', '2026-11-30T03:15:00.000Z');
    expect(calls.filter(([method]) => method === 'update')).toEqual([]);

    await jobs.ensure(
      'google_ads.sync',
      'org-1',
      '2026-11-30T03:15:00.000Z',
      '2026-11-30T03:45:00.000Z',
    );
    expect(calls).toContainEqual(['eq', 'attempts', 0]);
    expect(calls).toContainEqual(['gt', 'run_at', '2026-11-30T03:45:00.000Z']);
    expect(calls).toContainEqual(['gt', 'run_at', '2026-11-30T03:15:00.000Z']);
  });
});

/** Every column list a query asked for, as one array of column names per `select`. */
const selected = (calls: Array<[string, ...unknown[]]>) =>
  calls
    .filter(([method]) => method === 'select')
    .map(([, columns]) =>
      String(columns)
        .split(',')
        .map((column) => column.trim()),
    );

describe('the OAuth repositories (Supabase)', () => {
  const ORG = '11111111-1111-4111-8111-111111111111';
  const GRANT = '33333333-3333-4333-8333-333333333333';
  const USER = '44444444-4444-4444-8444-444444444444';
  const HASH = 'a'.repeat(64);
  const AT = '2026-12-03T12:00:00.000Z';
  const repos = (db: Parameters<typeof createSupabaseRepositories>[0]) =>
    createSupabaseRepositories(db);

  it('never reads a code’s or a token’s hash back, whatever it is asked', async () => {
    const { db, calls } = recordingClient();
    const { oauthGrants, oauthCodes, oauthTokens } = repos(db);
    await oauthGrants.create({
      id: GRANT,
      organization_id: ORG,
      client_id: 'zapier',
      authorized_by: USER,
      scopes: ['events:write', 'events:read'],
    });
    await oauthGrants.findById(GRANT);
    await oauthGrants.listActive(ORG);
    await oauthGrants.revoke(ORG, GRANT, USER, AT);
    await oauthGrants.revokeAll(ORG, USER, AT);
    await oauthCodes.findByHash(HASH);
    await oauthCodes.consume(HASH, GRANT, AT);
    await oauthTokens.findByHash(HASH);
    await oauthTokens.supersede(GRANT, AT);

    const lists = selected(calls);
    expect(lists.length).toBeGreaterThanOrEqual(9);
    for (const columns of lists) {
      expect(columns).not.toContain('code_hash');
      expect(columns).not.toContain('token_hash');
      expect(columns).not.toContain('*');
    }
    // What the API reads of each: the migration's own column names.
    expect(lists[0]).toEqual([
      'id',
      'organization_id',
      'client_id',
      'authorized_by',
      'scopes',
      'created_at',
      'last_used_at',
      'revoked_at',
    ]);
    expect(lists[5]).toEqual([
      'organization_id',
      'user_id',
      'client_id',
      'redirect_uri',
      'scopes',
      'code_challenge',
      'expires_at',
      'used_at',
      'grant_id',
    ]);
    expect(lists[7]).toEqual(['id', 'grant_id', 'kind', 'expires_at', 'superseded_at']);
  });

  it('writes exactly the migration’s columns for a connection, a code and tokens', async () => {
    const { db, calls } = recordingClient();
    const { oauthGrants, oauthCodes, oauthTokens } = repos(db);
    await oauthGrants.create({
      id: GRANT,
      organization_id: ORG,
      client_id: 'zapier',
      authorized_by: USER,
      scopes: ['events:read'],
    });
    await oauthCodes.create({
      code_hash: HASH,
      organization_id: ORG,
      user_id: USER,
      client_id: 'zapier',
      redirect_uri: 'https://zapier.com/return',
      scopes: ['events:read'],
      code_challenge: null,
      expires_at: AT,
    });
    await oauthTokens.create([
      { grant_id: GRANT, kind: 'access', token_hash: HASH, expires_at: AT },
      { grant_id: GRANT, kind: 'refresh', token_hash: 'b'.repeat(64), expires_at: null },
    ]);
    const inserts = calls.filter(([method]) => method === 'insert').map(([, row]) => row);
    expect(Object.keys(inserts[0] as object).sort()).toEqual(
      ['authorized_by', 'client_id', 'id', 'organization_id', 'scopes'].sort(),
    );
    expect(Object.keys(inserts[1] as object).sort()).toEqual(
      [
        'client_id',
        'code_challenge',
        'code_hash',
        'expires_at',
        'organization_id',
        'redirect_uri',
        'scopes',
        'user_id',
      ].sort(),
    );
    expect((inserts[2] as object[]).map((row) => Object.keys(row).sort())).toEqual(
      Array(2).fill(['expires_at', 'grant_id', 'kind', 'token_hash']),
    );
    expect(calls).toContainEqual(['from', 'oauth_grants']);
    expect(calls).toContainEqual(['from', 'oauth_authorization_codes']);
    expect(calls).toContainEqual(['from', 'oauth_tokens']);
  });

  it('takes a code in one statement: only while it is unused and not expired', async () => {
    const { db, calls } = recordingClient();
    await repos(db).oauthCodes.consume(HASH, GRANT, AT);
    expect(calls.filter(([method]) => method === 'from')).toEqual([
      ['from', 'oauth_authorization_codes'],
    ]);
    expect(calls).toContainEqual(['update', { used_at: AT, grant_id: GRANT }]);
    expect(calls).toContainEqual(['eq', 'code_hash', HASH]);
    expect(calls).toContainEqual(['is', 'used_at', null]);
    expect(calls).toContainEqual(['gt', 'expires_at', AT]);
  });

  it('marks a refresh token as used once, keeping the first time', async () => {
    const { db, calls } = recordingClient();
    await repos(db).oauthTokens.supersede(GRANT, AT);
    expect(calls).toContainEqual(['update', { superseded_at: AT }]);
    expect(calls).toContainEqual(['eq', 'id', GRANT]);
    expect(calls).toContainEqual(['eq', 'kind', 'refresh']);
    expect(calls).toContainEqual(['is', 'superseded_at', null]);
  });

  it('lists and ends connections inside one organization, and only ones still active', async () => {
    for (const work of [
      (db: Parameters<typeof repos>[0]) => repos(db).oauthGrants.listActive(ORG),
      (db: Parameters<typeof repos>[0]) => repos(db).oauthGrants.revoke(ORG, GRANT, USER, AT),
      (db: Parameters<typeof repos>[0]) => repos(db).oauthGrants.revokeAll(ORG, USER, AT),
    ]) {
      const { db, calls } = recordingClient();
      await work(db);
      expect(calls).toContainEqual(['eq', 'organization_id', ORG]);
      expect(calls).toContainEqual(['is', 'revoked_at', null]);
    }
    const { db, calls } = recordingClient();
    await repos(db).oauthGrants.revoke(ORG, GRANT, null, AT);
    expect(calls).toContainEqual(['eq', 'id', GRANT]);
    expect(calls).toContainEqual(['update', { revoked_at: AT, revoked_by: null }]);
  });

  it('removes only an ended connection’s tokens, expired access tokens and old codes', async () => {
    const one = recordingClient();
    await repos(one.db).oauthTokens.deleteByGrants([GRANT]);
    expect(one.calls).toEqual([['from', 'oauth_tokens'], ['delete'], ['in', 'grant_id', [GRANT]]]);

    const none = recordingClient();
    await repos(none.db).oauthTokens.deleteByGrants([]);
    await repos(none.db).oauthTokens.create([]);
    expect(none.calls).toEqual([]);

    const expired = recordingClient();
    await repos(expired.db).oauthTokens.deleteExpired(GRANT, AT);
    expect(expired.calls).toEqual([
      ['from', 'oauth_tokens'],
      ['delete'],
      ['eq', 'grant_id', GRANT],
      ['eq', 'kind', 'access'],
      ['lt', 'expires_at', AT],
    ]);

    const codes = recordingClient();
    await repos(codes.db).oauthCodes.deleteExpired(AT);
    expect(codes.calls).toEqual([
      ['from', 'oauth_authorization_codes'],
      ['delete'],
      ['lt', 'expires_at', AT],
    ]);
  });
});

describe('the events from other tools repository (Supabase)', () => {
  const ORG = '11111111-1111-4111-8111-111111111111';
  const event = {
    organization_id: ORG,
    oauth_grant_id: null,
    type: 'sale' as const,
    source_app: 'Stripe',
    external_id: 'ch_1',
    occurred_at: '2026-12-03T12:00:00.000Z',
    amount_micros: 49_900_000,
    currency: 'USD',
    quantity: null,
    sku: null,
    title: null,
    customer_hash: 'b'.repeat(64),
    attribution: 'click_id' as const,
    campaign_id: null,
    google_campaign_id: null,
    gclid: 'Cj0abc',
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
  };

  it('never reads the customer hash, the click id or the connection back', async () => {
    const { db, calls } = recordingClient();
    const events = createSupabaseRepositories(db).externalEvents;
    await events.insert(event);
    await events.listByOrganization(ORG, { limit: 50, offset: 0 });
    await events.latestReceivedAt(ORG);
    await events.listSince(ORG, '2026-11-03T12:00:00.000Z');

    const lists = selected(calls);
    expect(lists.length).toBeGreaterThanOrEqual(5);
    for (const columns of lists) {
      for (const hidden of [
        'customer_hash',
        'gclid',
        'oauth_grant_id',
        'google_campaign_id',
        '*',
      ]) {
        expect(columns).not.toContain(hidden);
      }
    }
    // An event as the API returns it: every name is a column of the migration.
    expect(lists[0]).toEqual([
      'id',
      'type',
      'source_app',
      'external_id',
      'occurred_at',
      'received_at',
      'amount_micros',
      'currency',
      'quantity',
      'sku',
      'title',
      'has_customer',
      'attribution',
      'campaign_id',
      'utm_source',
      'utm_medium',
      'utm_campaign',
    ]);
  });

  it('stores an event once per organization, tool and id, leaving a repeat untouched', async () => {
    const { db, calls } = recordingClient();
    await createSupabaseRepositories(db).externalEvents.insert(event);
    expect(calls).toContainEqual(['from', 'external_events']);
    const upsert = calls.find(([method]) => method === 'upsert')!;
    // Exactly the migration's columns; `has_customer` is worked out by the database.
    expect(Object.keys(upsert[1] as object).sort()).toEqual(Object.keys(event).sort());
    expect(upsert[2]).toEqual({
      onConflict: 'organization_id,source_app,external_id',
      ignoreDuplicates: true,
    });
    expect(calls.filter(([method]) => method === 'update')).toEqual([]);
    // The repeat is read back inside the same organization.
    expect(calls).toContainEqual(['eq', 'organization_id', ORG]);
    expect(calls).toContainEqual(['eq', 'source_app', 'Stripe']);
    expect(calls).toContainEqual(['eq', 'external_id', 'ch_1']);
  });

  it('reads one organization’s events only', async () => {
    const events = (db: Parameters<typeof createSupabaseRepositories>[0]) =>
      createSupabaseRepositories(db).externalEvents;
    for (const work of [
      (db: Parameters<typeof events>[0]) =>
        events(db).listByOrganization(ORG, { limit: 50, offset: 0 }),
      (db: Parameters<typeof events>[0]) => events(db).latestReceivedAt(ORG),
      (db: Parameters<typeof events>[0]) => events(db).listSince(ORG, '2026-11-03T12:00:00.000Z'),
    ]) {
      const { db, calls } = recordingClient();
      await work(db);
      expect(calls).toContainEqual(['eq', 'organization_id', ORG]);
    }
    const { db, calls } = recordingClient();
    await events(db).listSince(ORG, '2026-11-03T12:00:00.000Z');
    expect(calls).toContainEqual(['gte', 'received_at', '2026-11-03T12:00:00.000Z']);
  });
});

describe('the saved AI chats (Supabase)', () => {
  it('reads the chat after the last clear, both kinds of run, newest first', async () => {
    const { db, calls } = recordingClient();
    await createSupabaseRepositories(db).aiRuns.listChat(
      'org-1',
      ['owner_request', 'suggest_changes'],
      '2026-06-20T12:00:00Z',
      50,
    );
    expect(calls).toContainEqual(['from', 'ai_runs']);
    expect(calls).toContainEqual(['eq', 'organization_id', 'org-1']);
    expect(calls).toContainEqual(['in', 'purpose', ['owner_request', 'suggest_changes']]);
    expect(calls).toContainEqual(['eq', 'status', 'succeeded']);
    expect(calls).toContainEqual(['gt', 'created_at', '2026-06-20T12:00:00Z']);
    expect(calls).toContainEqual(['order', 'created_at', { ascending: false }]);
    expect(calls).toContainEqual(['limit', 50]);
  });

  it('deletes only the organization’s saved chats, and reads back what is saved', async () => {
    const { db, calls } = recordingClient();
    const repos = createSupabaseRepositories(db);
    await repos.aiChat.deleteSaved('org-1');
    expect(calls).toContainEqual(['from', 'ai_saved_chats']);
    expect(calls).toContainEqual(['eq', 'organization_id', 'org-1']);
    calls.length = 0;
    await repos.aiChat.listSaved('org-1', 5);
    const select = calls.find(([method]) => method === 'select')!;
    expect(String(select[1])).toMatch(/\bexchanges\b/);
    expect(String(select[1])).toMatch(/\bcreated_at\b/);
    expect(calls).toContainEqual(['limit', 5]);
  });
});
