import type { Logger } from 'pino';
import type {
  AccountBrain,
  AutopilotStatus,
  BrainFact,
  BrainSource,
  BusinessProfile,
  BusinessSummary,
  Campaign,
  ExternalEventSummary,
} from '@adnest/shared';
import { conversionTracking } from '../metrics/accountSignals';
import type { Repositories } from '../repositories/types';
import { emptyProfile, missingAnswers, storeFigures } from './businessProfileService';

export type AccountBrainRepos = Pick<
  Repositories,
  'businessProfiles' | 'campaigns' | 'connections' | 'accountSignals'
>;

export type AccountBrainDeps = {
  logger: Pick<Logger, 'warn'>;
  now?: () => Date;
  /** The store's sales over 30 days (businessService.summaryFor). */
  business?: (organizationId: string) => Promise<BusinessSummary>;
  /** Events other tools sent in (zapier service summaryFor). */
  otherEvents?: (organizationId: string) => Promise<ExternalEventSummary>;
  /** The owner's Autopilot limits and whether the plan includes it (autopilot statusFor). */
  autopilot?: (organizationId: string) => Promise<AutopilotStatus>;
};

const known = <T>(value: T, source: BrainSource): BrainFact<T> => ({ known: true, value, source });
const unknown = (why: string): { known: false; why: string } => ({ known: false, why });

const NOT_ANSWERED = 'The owner has not said.';
const UNREADABLE = 'Could not be read just now.';
const NO_GOOGLE = 'Google Ads is not connected.';
const NO_STORE = 'No store is connected.';

/** An owner's answer, or why it is unknown. Empty text and empty lists are unanswered. */
function answer<T>(value: T | null, why: string): BrainFact<T> {
  if (value === null || (Array.isArray(value) && value.length === 0)) return unknown(why);
  return known(value, 'owner');
}

/** The tracking verdict without the per-action detail. */
function trackingFacts(...args: Parameters<typeof conversionTracking>) {
  const { actions: _actions, ...verdict } = conversionTracking(...args);
  return verdict;
}

/**
 * Pure: the Account Brain from what was loaded. `undefined` means a load failed; null means
 * there is nothing to load (no store, no Zapier, no Autopilot wired in).
 */
export function buildAccountBrain(input: {
  organizationId: string;
  now: Date;
  profile: BusinessProfile | null | undefined;
  campaigns: Campaign[] | undefined;
  googleConnection: Awaited<ReturnType<Repositories['connections']['findByProvider']>> | undefined;
  accountStatus: Awaited<ReturnType<Repositories['accountSignals']['accountStatus']>> | undefined;
  signals: Awaited<ReturnType<Repositories['accountSignals']['list']>> | undefined;
  business: BusinessSummary | null | undefined;
  otherEvents: ExternalEventSummary | null | undefined;
  autopilot: AutopilotStatus | null | undefined;
}): AccountBrain {
  const { now, business } = input;
  const today = now.toISOString().slice(0, 10);
  const profileRead = input.profile !== undefined;
  const profile = input.profile ?? emptyProfile(input.organizationId);
  // Until an owner saves once, the profile's currency is only the table's default.
  const saved = profileRead && profile.updated_at !== null;
  const noAnswer = profileRead ? NOT_ANSWERED : UNREADABLE;
  const fromStore = storeFigures(business ?? null);
  // An owner's answer wins; the store's figure fills in only where the owner gave none.
  const figure = (owned: number | null, stored: number | null | undefined): BrainFact<number> =>
    owned !== null
      ? known(owned, 'owner')
      : stored != null
        ? known(stored, 'store')
        : unknown(business === undefined ? UNREADABLE : noAnswer);

  const connection = input.googleConnection;
  const connected = connection != null;
  const googleWhy = (stillUnknown: string) =>
    connection === undefined ? UNREADABLE : connected ? stillUnknown : NO_GOOGLE;

  const status = input.accountStatus;
  const signals = input.signals;
  const google = (input.campaigns ?? []).filter(
    (c) => c.source === 'google_ads' && c.status !== 'removed',
  );
  const states = new Map(signals?.campaignStates.map((s) => [s.campaign_id, s]));
  const enabled = google.filter((c) => c.status === 'enabled');

  return {
    organization_id: input.organizationId,
    generated_at: now.toISOString(),
    business: {
      type: answer(profile.business_type, noAnswer),
      industry: answer(profile.industry, noAnswer),
      website: answer(profile.website, noAnswer),
      website_text: answer(
        profile.website_text,
        profile.website ? 'The website has not been read yet.' : noAnswer,
      ),
      offering: answer(profile.offering, noAnswer),
      target_customer: answer(profile.target_customer, noAnswer),
      locations: answer(profile.locations_served, noAnswer),
      goal: answer(profile.primary_goal, noAnswer),
      result_definition: answer(profile.conversion_definition, noAnswer),
      seasonality: answer(profile.seasonality, noAnswer),
      competitors: answer(profile.competitors, noAnswer),
      currency: saved ? known(profile.currency, 'owner') : unknown(noAnswer),
      monthly_budget_micros: answer(profile.monthly_ad_budget_micros, noAnswer),
      average_order_value_micros: figure(
        profile.average_order_value_micros,
        fromStore?.average_order_value_micros,
      ),
      gross_margin_pct: figure(profile.gross_margin_pct, fromStore?.gross_margin_pct),
      customer_lifetime_value_micros: answer(profile.customer_lifetime_value_micros, noAnswer),
      missing: profileRead ? missingAnswers(profile, fromStore) : [],
    },
    top_products:
      business === undefined
        ? unknown(UNREADABLE)
        : business === null
          ? unknown('Not available here.')
          : !business.has_store
            ? unknown(NO_STORE)
            : known(
                business.products.slice(0, 10).map((p) => ({
                  product_id: p.product_id,
                  title: p.title,
                  units_sold: p.units_sold,
                  sales_micros: p.sales_micros,
                  margin_pct: p.margin_pct,
                })),
                'store',
              ),
    google_ads: {
      connection: connected
        ? known(
            {
              status: connection.status,
              account_id: connection.external_account_id,
              account_name: connection.account_name,
              last_synced_at: connection.last_synced_at,
            },
            'google_ads',
          )
        : unknown(googleWhy(NO_GOOGLE)),
      account_status: status?.account_status
        ? known(status.account_status, 'google_ads')
        : unknown(googleWhy(status === undefined ? UNREADABLE : 'Not synced yet.')),
      optimization_score:
        status?.optimization_score != null
          ? known(status.optimization_score, 'google_ads')
          : unknown(googleWhy('Google has not scored the account.')),
      conversion_tracking:
        signals?.conversionActionsSyncedAt != null
          ? known(trackingFacts(signals.conversionActions, today), 'google_ads')
          : unknown(
              googleWhy(signals === undefined ? UNREADABLE : 'Conversion actions not synced yet.'),
            ),
      campaigns:
        input.campaigns === undefined
          ? unknown(UNREADABLE)
          : google.length === 0
            ? unknown(googleWhy('No Google Ads campaigns synced yet.'))
            : known(
                {
                  // One Google Ads account has one currency.
                  currency: google[0]!.currency,
                  enabled_daily_budget_micros: enabled.reduce(
                    (sum, c) => sum + (c.daily_budget_micros ?? 0),
                    0,
                  ),
                  spend_month_micros: google.reduce((sum, c) => sum + c.spend_month_micros, 0),
                  conversions_month: google.reduce((sum, c) => sum + c.conversions_month, 0),
                  list: google.map((c) => ({
                    id: c.id,
                    name: c.name,
                    status: c.status,
                    daily_budget_micros: c.daily_budget_micros,
                    channel_type: states.get(c.id)?.channel_type ?? null,
                    bidding_strategy_type: states.get(c.id)?.bidding_strategy_type ?? null,
                    primary_status: states.get(c.id)?.primary_status ?? null,
                  })),
                },
                'google_ads',
              ),
    },
    autopilot: input.autopilot
      ? known(input.autopilot, 'adnest')
      : unknown(input.autopilot === undefined ? UNREADABLE : 'Not available here.'),
    product_mappings:
      // The summary names each link's campaign and product; the stored rows have ids only.
      business === undefined
        ? unknown(UNREADABLE)
        : business === null
          ? unknown('Not available here.')
          : known(business.product_links, 'adnest'),
    signals: {
      store:
        business === undefined
          ? unknown(UNREADABLE)
          : business === null
            ? unknown('Not available here.')
            : !business.has_store
              ? unknown(NO_STORE)
              : known(
                  {
                    period: business.period,
                    currency: business.currency,
                    orders: business.orders,
                    product_sales_micros: business.product_sales_micros,
                    ad_spend_micros: business.ad_spend_micros,
                    ad_currency: business.ad_currency,
                    estimated_contribution_micros: business.estimated_contribution_micros,
                    estimated_contribution_after_ads_micros:
                      business.estimated_contribution_after_ads_micros,
                    unknown_because: business.unknown_because,
                    stock_alerts: business.stock_alerts,
                  },
                  'store',
                ),
      other_events: input.otherEvents
        ? known(input.otherEvents, 'zapier')
        : unknown(input.otherEvents === undefined ? UNREADABLE : 'Not available here.'),
    },
  };
}

/**
 * The standard business context for Google Ads intelligence: composed from what AdNest
 * already stores, never stored itself. Each load is optional; one that fails is logged and
 * its facts read as unknown. The organization must come from the caller's profile.
 */
export function createAccountBrainService(repos: AccountBrainRepos, deps: AccountBrainDeps) {
  const { logger, now = () => new Date() } = deps;
  const optional = async <T>(load: () => Promise<T>, what: string): Promise<T | undefined> => {
    try {
      return await load();
    } catch (error) {
      logger.warn({ err: error }, `Account Brain could not read ${what}`);
      return undefined;
    }
  };

  async function allCampaigns(organizationId: string): Promise<Campaign[]> {
    const found: Campaign[] = [];
    for (let offset = 0; ; offset += 100) {
      const page = await repos.campaigns.listByOrganization(organizationId, { limit: 100, offset });
      found.push(...page.data);
      if (page.data.length < 100 || offset + 100 >= page.total) return found;
    }
  }

  async function brainFor(organizationId: string): Promise<AccountBrain> {
    const [
      profile,
      campaigns,
      googleConnection,
      accountStatus,
      signals,
      business,
      otherEvents,
      autopilot,
    ] = await Promise.all([
      optional(
        () => repos.businessProfiles.findByOrganization(organizationId),
        'the business profile',
      ),
      optional(() => allCampaigns(organizationId), 'the campaigns'),
      optional(
        () => repos.connections.findByProvider(organizationId, 'google_ads'),
        'the Google Ads connection',
      ),
      optional(() => repos.accountSignals.accountStatus(organizationId), 'the account status'),
      optional(() => repos.accountSignals.list(organizationId), 'the account signals'),
      deps.business ? optional(() => deps.business!(organizationId), 'the store summary') : null,
      deps.otherEvents
        ? optional(() => deps.otherEvents!(organizationId), 'the Zapier events')
        : null,
      deps.autopilot
        ? optional(() => deps.autopilot!(organizationId), 'the Autopilot settings')
        : null,
    ]);
    return buildAccountBrain({
      organizationId,
      now: now(),
      profile,
      campaigns,
      googleConnection,
      accountStatus,
      signals,
      business,
      otherEvents,
      autopilot,
    });
  }

  return { brainFor };
}

export type AccountBrainService = ReturnType<typeof createAccountBrainService>;
