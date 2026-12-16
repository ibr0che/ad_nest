/**
 * The business outcome: ad spend through to the results this kind of business cares about,
 * put together by code from AdNest's copies (Google Ads figures by day, the store's summary
 * and Zapier event counts). Pure: no I/O.
 *
 * Honesty rules:
 * - A stage is shown only when a real figure backs it. Unknown is left out (and listed in
 *   `missing` with how to get it), never shown as 0.
 * - Google's conversions of 0 are not shown: without conversion tracking Google reports 0.
 * - Amounts in different currencies are never added together.
 */
import type {
  BusinessOutcome,
  BusinessProfile,
  BusinessSummary,
  CampaignPerformance,
  ExternalEventSummary,
  InboundEventType,
  OutcomeModel,
  OutcomeStage,
  OutcomeStageKey,
} from '@adnest/shared';

type Found = Omit<OutcomeStage, 'key' | 'label' | 'rate_from_previous'>;
type Data = {
  google: { cost: number; clicks: number; conversions: number; value: number } | null;
  currency: string | null;
  /** The store's summary, only when it has orders in the period. */
  store: BusinessSummary | null;
  events: ExternalEventSummary | null;
};
type Step = {
  key: OutcomeStageKey;
  label: string;
  /** How to get this stage when nothing backs it; null for one never asked for. */
  how: string | null;
  find: (data: Data) => Found | null;
};

const CONNECT_GOOGLE = 'Connect Google Ads.';
const CONNECT_SHOPIFY = 'Connect your Shopify store.';
const viaZapier = (what: string, type: InboundEventType) =>
  `Send ${what} from the tool you keep them in through Zapier (event type “${type}”).`;

const count = (source: Found['source'], value: number, note: string | null = null): Found => ({
  value,
  unit: 'count',
  currency: null,
  source,
  note,
});
const money = (
  source: Found['source'],
  value: number,
  currency: string,
  note: string | null = null,
): Found => ({ value, unit: 'money', currency, source, note });

/** Zapier events count everything the sending tool saw, not only what came from ads. */
const ALL_SOURCES = 'All sent in through Zapier, not only from ads.';

function eventCount({ events }: Data, type: InboundEventType): Found | null {
  const rows = events?.rows.filter((row) => row.type === type) ?? [];
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const fromAds = rows.reduce((sum, row) => sum + row.attributed_to_campaign, 0);
  return total > 0 ? count('zapier', total, fromAds < total ? ALL_SOURCES : null) : null;
}

/**
 * The amounts of the first type that has any: "revenue" events, else "sale" events. Both
 * are not added, since one tool may send a sale and its revenue for the same deal.
 */
function eventAmount({ events }: Data): Found | null {
  for (const type of ['revenue', 'sale'] as const) {
    const rows = events?.rows.filter((r) => r.type === type && r.amount_micros !== null) ?? [];
    if (rows.length === 0) continue;
    const currencies = new Set(rows.map((row) => row.currency));
    if (currencies.size !== 1 || rows[0]!.currency === null) return null;
    const total = rows.reduce((sum, row) => sum + row.amount_micros!, 0);
    return money('zapier', total, rows[0]!.currency, ALL_SOURCES);
  }
  return null;
}

const googleConversions = ({ google }: Data): Found | null =>
  google && google.conversions > 0 ? count('google_ads', google.conversions) : null;

const firstOf =
  (...finders: Array<(data: Data) => Found | null>) =>
  (data: Data) => {
    for (const find of finders) {
      const found = find(data);
      if (found) return found;
    }
    return null;
  };

const SPEND: Step = {
  key: 'spend',
  label: 'Ad spend',
  how: CONNECT_GOOGLE,
  find: ({ google, currency }) =>
    google && currency ? money('google_ads', google.cost, currency) : null,
};
const CLICKS: Step = {
  key: 'clicks',
  label: 'Clicks',
  how: CONNECT_GOOGLE,
  find: ({ google }) => (google ? count('google_ads', google.clicks) : null),
};
const REVENUE_FROM_EVENTS: Step = {
  key: 'revenue',
  label: 'Revenue',
  how: viaZapier('sales with their amounts', 'revenue'),
  find: eventAmount,
};

const STEPS: Record<OutcomeModel, Step[]> = {
  ecommerce: [
    SPEND,
    CLICKS,
    {
      key: 'purchases',
      label: 'Purchases',
      how: CONNECT_SHOPIFY,
      find: firstOf(
        ({ store }) => (store ? count('shopify', store.orders) : null),
        (data) => eventCount(data, 'sale'),
        (data) => {
          const found = googleConversions(data);
          return found && { ...found, note: 'As Google Ads counts its conversions.' };
        },
      ),
    },
    {
      key: 'revenue',
      label: 'Revenue',
      how: CONNECT_SHOPIFY,
      find: firstOf(
        ({ store }) =>
          store?.currency
            ? money(
                'shopify',
                store.product_sales_micros,
                store.currency,
                'Product sales after discounts.',
              )
            : null,
        eventAmount,
      ),
    },
    {
      key: 'refunds',
      label: 'Refunds',
      how: null,
      find: ({ store }) =>
        store?.currency ? money('shopify', store.refunded_micros, store.currency) : null,
    },
    {
      key: 'contribution',
      label: 'Estimated contribution',
      how: null,
      find: ({ store }) =>
        store?.currency && store.estimated_contribution_after_ads_micros !== null
          ? money(
              'shopify',
              store.estimated_contribution_after_ads_micros,
              store.currency,
              'Estimate: sales minus the cost of goods and ad spend. Shipping and fees are not known.',
            )
          : null,
    },
  ],
  lead_generation: [
    SPEND,
    CLICKS,
    {
      key: 'leads',
      label: 'Leads',
      how: 'Set up conversion tracking in Google Ads, or send leads through Zapier (event type “lead”).',
      find: firstOf(googleConversions, (data) => eventCount(data, 'lead')),
    },
    {
      key: 'sales',
      label: 'Sales or policies',
      how: viaZapier('closed sales or policies', 'sale'),
      find: (data) => eventCount(data, 'sale'),
    },
    REVENUE_FROM_EVENTS,
  ],
  local_service: [
    SPEND,
    CLICKS,
    {
      key: 'leads',
      label: 'Calls and leads',
      how: 'Set up call and form tracking in Google Ads, or send leads through Zapier (event type “lead”).',
      find: firstOf(googleConversions, (data) => eventCount(data, 'lead')),
    },
    {
      key: 'bookings',
      label: 'Booked jobs',
      how: viaZapier('booked jobs', 'booking'),
      find: (data) => eventCount(data, 'booking'),
    },
    REVENUE_FROM_EVENTS,
  ],
  saas: [
    SPEND,
    CLICKS,
    {
      key: 'signups',
      label: 'Sign-ups or trials',
      how: 'Set up sign-up tracking in Google Ads.',
      find: googleConversions,
    },
    {
      key: 'customers',
      label: 'Paying customers',
      how: viaZapier('new paying customers', 'customer'),
      find: (data) => eventCount(data, 'customer'),
    },
    REVENUE_FROM_EVENTS,
  ],
  general: [
    SPEND,
    CLICKS,
    {
      key: 'conversions',
      label: 'Conversions',
      how: 'Set up conversion tracking in Google Ads.',
      find: googleConversions,
    },
    {
      key: 'sales',
      label: 'Sales',
      how: null,
      find: (data) => eventCount(data, 'sale'),
    },
    {
      key: 'revenue',
      label: 'Revenue',
      how: null,
      find: firstOf(eventAmount, ({ google, currency }) =>
        google && google.value > 0 && currency
          ? money('google_ads', google.value, currency, 'As Google Ads values its conversions.')
          : null,
      ),
    },
  ],
};

/** The profile's kind of business; without one, its goal, then whether a store is connected. */
export function outcomeModel(
  profile: Pick<BusinessProfile, 'business_type' | 'primary_goal'> | null,
  hasStore: boolean,
): { model: OutcomeModel; guessed: boolean } {
  switch (profile?.business_type) {
    case 'online_store':
      return { model: 'ecommerce', guessed: false };
    case 'lead_generation':
    case 'local_service':
    case 'saas':
      return { model: profile.business_type, guessed: false };
  }
  const goal = profile?.primary_goal;
  if (goal === 'online_sales' || (goal == null && hasStore))
    return { model: 'ecommerce', guessed: true };
  if (goal === 'leads') return { model: 'lead_generation', guessed: true };
  if (goal === 'phone_calls' || goal === 'store_visits')
    return { model: 'local_service', guessed: true };
  // "Something else" was the owner's answer; no answer at all is a guess.
  return { model: 'general', guessed: profile?.business_type == null };
}

export function buildBusinessOutcome(input: {
  profile: Pick<BusinessProfile, 'business_type' | 'primary_goal'> | null;
  /** Figures by day over the period; null when they could not be read. */
  performance: CampaignPerformance | null;
  /** Null when the plan does not include the store's figures or they could not be read. */
  business: BusinessSummary | null;
  events: ExternalEventSummary | null;
  period: BusinessOutcome['period'];
}): BusinessOutcome {
  const { performance, business } = input;
  const hasStore = business?.has_store ?? false;
  const { model, guessed } = outcomeModel(input.profile, hasStore);

  const hasFigures = performance && (performance.has_google_ads || performance.includes_samples);
  const google = hasFigures
    ? performance.buckets.reduce(
        (sum, b) => ({
          cost: sum.cost + b.totals.cost_micros,
          clicks: sum.clicks + b.totals.clicks,
          conversions: sum.conversions + b.totals.conversions,
          value: sum.value + b.totals.conversion_value_micros,
        }),
        { cost: 0, clicks: 0, conversions: 0, value: 0 },
      )
    : null;
  // shortcut: a store with no orders in the period shows no purchases (0 is not told apart
  // from a store whose sync failed), upgrade by exposing the store's sync state in the summary.
  const store = hasStore && business && business.orders > 0 ? business : null;
  const data: Data = {
    google,
    currency: performance?.currency ?? null,
    store,
    events: input.events,
  };

  const stages: OutcomeStage[] = [];
  const missing: BusinessOutcome['missing'] = [];
  let lastCount: number | null = null;
  for (const step of STEPS[model]) {
    const found = step.find(data);
    if (!found) {
      if (step.how) {
        missing.push({ label: step.label, how: step.how });
      } else if (step.key === 'contribution' && store?.unknown_because) {
        // The store summary says why its contribution is unknown.
        missing.push({ label: step.label, how: store.unknown_because });
      }
      continue;
    }
    let rate: number | null = null;
    if (found.unit === 'count') {
      // Over 1 means the two counts measure different things (Zapier counts every source).
      if (lastCount !== null && lastCount > 0 && found.value <= lastCount)
        rate = found.value / lastCount;
      lastCount = found.value;
    }
    stages.push({ key: step.key, label: step.label, ...found, rate_from_previous: rate });
  }

  const results = stages.filter((s) => s.unit === 'count' && s.key !== 'clicks');
  const values = stages.filter((s) => s.unit === 'money' && !['spend', 'refunds'].includes(s.key));
  return {
    model,
    model_guessed: guessed,
    period: input.period,
    includes_samples: Boolean(hasFigures && performance.includes_samples),
    stages,
    primary_result: results.at(-1)?.key ?? null,
    primary_value: values.at(-1)?.key ?? null,
    missing,
  };
}
