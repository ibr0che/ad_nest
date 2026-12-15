import { describe, expect, it } from 'vitest';
import type { Campaign } from '@adnest/shared';
import { KNOWLEDGE_ENTRIES } from '../knowledge/entries';
import {
  KNOWLEDGE,
  MAX_ENTRIES_PER_REQUEST,
  knowledgeForPrompt,
  overdueFacts,
  selectKnowledge,
} from '../knowledge';
import { knowledgeEntrySchema, type KnowledgeSignal } from '../knowledge/types';
import {
  REQUEST_SYSTEM_PROMPT,
  SUGGESTION_SYSTEM_PROMPT,
  buildOwnerRequest,
  buildSuggestionRequest,
  knowledgeSignals,
  type PromptContext,
} from '../ai/suggestionPrompt';
import { ORG_A } from './helpers';

const TODAY = new Date('2026-11-28T12:00:00.000Z');
const campaign = (overrides: Partial<Campaign> = {}): Campaign => ({
  id: 'c1',
  organization_id: ORG_A.id,
  source: 'google_ads',
  external_id: '11',
  name: 'Search',
  status: 'enabled',
  currency: 'USD',
  daily_budget_micros: 50_000_000,
  spend_month_micros: 10_000_000,
  clicks_month: 12,
  conversions_month: 0,
  synced_at: '2026-11-28T08:00:00.000Z',
  created_at: '2026-11-01T00:00:00.000Z',
  ...overrides,
});
const context = (overrides: Partial<PromptContext> = {}): PromptContext => ({
  campaigns: [campaign()],
  budget: null,
  products: [],
  productTotal: 0,
  pending: [],
  decided: [],
  today: TODAY,
  ...overrides,
});
const ids = (entries: readonly { id: string }[]) => entries.map((entry) => entry.id);
const none = new Set<KnowledgeSignal>();

describe('knowledge entries', () => {
  it('all pass the schema and have unique ids', () => {
    for (const entry of KNOWLEDGE_ENTRIES) knowledgeEntrySchema.parse(entry);
    expect(new Set(ids(KNOWLEDGE)).size).toBe(KNOWLEDGE.length);
  });

  it('keep Google facts and AdNest strategy apart by id and kind', () => {
    for (const entry of KNOWLEDGE) {
      expect(entry.id.startsWith(entry.kind === 'google_fact' ? 'fact.' : 'strategy.')).toBe(true);
    }
  });

  it('only cite official Google pages, read no later than they were checked', () => {
    for (const entry of KNOWLEDGE) {
      if (entry.kind !== 'google_fact') continue;
      expect(entry.source.url).toMatch(/^https:\/\/(support|developers)\.google\.com\//);
      expect(entry.retrieved_at <= entry.last_checked).toBe(true);
    }
  });

  it('rest strategies only on entries that exist', () => {
    const known = new Set(ids(KNOWLEDGE));
    for (const entry of KNOWLEDGE) {
      if (entry.kind === 'adnest_strategy') {
        for (const id of entry.based_on) expect(known.has(id), `${entry.id} → ${id}`).toBe(true);
      }
    }
  });

  it('rejects a fact from an unofficial source', () => {
    const fact = KNOWLEDGE_ENTRIES.find((entry) => entry.kind === 'google_fact')!;
    const bad = { ...fact, source: { url: 'https://example-seo-blog.com/ads', title: 'Tips' } };
    expect(knowledgeEntrySchema.safeParse(bad).success).toBe(false);
  });
});

describe('selectKnowledge', () => {
  it('puts entries matching the owner’s words first', () => {
    const chosen = selectKnowledge({
      request: 'What bidding strategy should I use?',
      signals: none,
    });
    expect(ids(chosen).slice(0, 2)).toEqual(
      expect.arrayContaining(['strategy.bidding.choose_by_history']),
    );
    expect(ids(chosen)).toContain('fact.bidding.by_goal');
  });

  it('matches whole words only', () => {
    // "ad" must not match inside "bad" or "address".
    const chosen = selectKnowledge({ request: 'my address is bad', signals: none });
    expect(ids(chosen)).not.toContain('fact.ads.responsive_search_ads');
  });

  it('gives a do-it-yourself question the steps from Google’s page', () => {
    const chosen = selectKnowledge({
      request: 'How do I add sitelinks myself?',
      signals: none,
    });
    expect(ids(chosen)[0]).toBe('fact.ads.sitelinks_steps');
    expect(knowledgeForPrompt(chosen)[0]).toMatchObject({
      source_url: 'https://support.google.com/google-ads/answer/2375416',
    });
  });

  it('adds entries from the account’s signals, and always-entries last', () => {
    const chosen = selectKnowledge({ request: null, signals: new Set(['no_conversions']) });
    expect(ids(chosen).slice(0, 2)).toEqual([
      'fact.conversions.measurement',
      'strategy.conversions.tracking_first',
    ]);
    expect(ids(chosen)).toContain('strategy.decisions.enough_evidence');
  });

  it('never returns more than the limit and is deterministic', () => {
    const request = 'budget bidding keywords negative roas stock shopping pmax ads location';
    const a = selectKnowledge({ request, signals: new Set(['store', 'keywords']) });
    const b = selectKnowledge({ request, signals: new Set(['store', 'keywords']) });
    expect(a.length).toBe(MAX_ENTRIES_PER_REQUEST);
    expect(ids(a)).toEqual(ids(b));
  });

  it('labels each entry for the model by type, with the check date on facts', () => {
    const [fact, strategy] = knowledgeForPrompt([
      KNOWLEDGE.find((entry) => entry.id === 'fact.bidding.target_roas')!,
      KNOWLEDGE.find((entry) => entry.id === 'strategy.bidding.choose_by_history')!,
    ]);
    expect(fact).toMatchObject({ type: 'google_documentation', checked_on: '2026-11-28' });
    expect(strategy).toMatchObject({ type: 'adnest_approach' });
    expect(strategy).not.toHaveProperty('checked_on');
  });
});

describe('overdueFacts', () => {
  it('lists facts past their re-check date only', () => {
    expect(overdueFacts(TODAY)).toEqual([]);
    const later = overdueFacts(new Date('2027-12-31T00:00:00Z'));
    expect(later.length).toBe(KNOWLEDGE.filter((entry) => entry.kind === 'google_fact').length);
    expect(later[0]).toHaveProperty('url');
  });
});

describe('knowledge in the AI prompts', () => {
  it('both system prompts tell the model to keep facts and recommendations apart', () => {
    for (const prompt of [SUGGESTION_SYSTEM_PROMPT, REQUEST_SYSTEM_PROMPT]) {
      expect(prompt).toContain('google_documentation');
      expect(prompt).toContain('adnest_approach');
      expect(prompt).toContain('not certain');
    }
  });

  it('works out signals from the account data', () => {
    const signals = knowledgeSignals(context());
    // 12 clicks this month, none in the stored 14 days, no conversions.
    expect([...signals].sort()).toEqual(['low_data', 'no_conversions']);
  });

  it('sends a knowledge block separate from the account data', () => {
    const review = buildSuggestionRequest(context());
    expect(review).toContain('<google_ads_knowledge>');
    expect(review.indexOf('</account_data>')).toBeLessThan(
      review.indexOf('<google_ads_knowledge>'),
    );
    expect(review).toContain('strategy.conversions.tracking_first');

    const asked = buildOwnerRequest(context(), 'Should I use target ROAS?');
    const block = asked.slice(
      asked.indexOf('<google_ads_knowledge>'),
      asked.indexOf('<owner_request>'),
    );
    expect(block).toContain('fact.bidding.target_roas');
  });

  it('keeps the knowledge block small', () => {
    const asked = buildOwnerRequest(
      context(),
      'budget bidding keywords negative roas stock shopping pmax ads location tracking',
    );
    const block = asked.slice(
      asked.indexOf('<google_ads_knowledge>'),
      asked.indexOf('<owner_request>'),
    );
    expect(block.length).toBeLessThan(7_000);
  });
});
