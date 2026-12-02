import type { BusinessSummary, ProductLink } from '@adnest/shared';
import { requireOrganizationId } from '../lib/orgScope';
import { summarizeBusiness } from '../metrics/business';
import { productAdSpend } from '../metrics/productMapping';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

/** Days the summary covers, ending today. */
export const BUSINESS_PERIOD_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * The organization's business over the last BUSINESS_PERIOD_DAYS days: store sales, the
 * cost of the goods sold, Google Ads spend and stock running out. Read only from AdNest's
 * synced copies, never live from Shopify or Google, so it is quick. Any member may read it.
 */
export function createBusinessService(
  repos: Pick<
    Repositories,
    | 'connections'
    | 'orders'
    | 'productVariants'
    | 'metricsDaily'
    | 'campaigns'
    | 'syncRuns'
    | 'productMappings'
    | 'productMetricsDaily'
  >,
  { now = Date.now }: { now?: () => number } = {},
) {
  return {
    /** The caller's own organization's summary. */
    summary(user: AuthUser): Promise<BusinessSummary> {
      return summaryFor(requireOrganizationId(user));
    },
    /**
     * The summary for an organization code has already resolved from a signed-in person's
     * profile (the AI, for the owner who asked). Never pass an id from a request.
     */
    summaryFor,
  };

  async function summaryFor(organizationId: string): Promise<BusinessSummary> {
    const today = now();
    const period = {
      from: isoDate(today - (BUSINESS_PERIOD_DAYS - 1) * DAY_MS),
      to: isoDate(today),
      days: BUSINESS_PERIOD_DAYS,
    };

    const [store, googleAds] = await Promise.all([
      repos.connections.findByProvider(organizationId, 'shopify'),
      repos.connections.findByProvider(organizationId, 'google_ads'),
    ]);
    const hasStore = store?.external_account_id != null;

    const both = hasStore && googleAds !== null;
    const [orders, variants, adSpend, linkData, campaigns] = await Promise.all([
      hasStore
        ? repos.orders.listPlacedSince(organizationId, 'shopify', `${period.from}T00:00:00Z`)
        : Promise.resolve([]),
      hasStore ? repos.productVariants.listWithProducts(organizationId) : Promise.resolve([]),
      googleAds ? adSpendFor(organizationId, googleAds.id, period.from) : Promise.resolve(null),
      both ? productLinkData(organizationId, period.from) : Promise.resolve(null),
      both ? googleCampaignNames(organizationId) : Promise.resolve(new Map<string, string>()),
    ]);
    const storedLinks = linkData?.links ?? [];

    const productTitles = new Map(variants.map((v) => [v.product_id, v.product_title]));
    const links: ProductLink[] = storedLinks.flatMap((link) => {
      const campaignName = campaigns.get(link.campaign_id);
      if (campaignName === undefined) return [];
      return [
        {
          campaign_id: link.campaign_id,
          campaign_name: campaignName,
          product_id: link.product_id,
          product_title: productTitles.get(link.product_id) ?? 'Untitled product',
          confidence: link.confidence,
          evidence: link.evidence.map((item) => item.detail),
        },
      ];
    });
    const productAds = linkData ? productAdSpend(linkData.links, linkData.days) : null;
    // Whether the store's copy can be trusted: a store whose latest sync failed, or that was
    // never synced since it was connected, has orders AdNest has not seen.
    const [storeRun] = store
      ? await repos.syncRuns.latestByConnections([store.id]).catch(() => [])
      : [];
    return summarizeBusiness({
      hasStore,
      storeSynced: storeRun?.status === 'succeeded',
      orders,
      variants,
      adSpend,
      period,
      productAds,
      links,
    });
  }

  /**
   * The stored product links and product figures, read together. If either cannot be read
   * the summary still loads, with no links and product spend unknown: never spend wrongly
   * counted as "not linked".
   */
  async function productLinkData(organizationId: string, from: string) {
    try {
      const [links, days] = await Promise.all([
        repos.productMappings.listByOrganization(organizationId),
        repos.productMetricsDaily.listSince(organizationId, from),
      ]);
      return { links, days };
    } catch {
      return null;
    }
  }

  /** The names of the organization's Google Ads campaigns, by AdNest id. */
  async function googleCampaignNames(organizationId: string): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    for (let offset = 0; ; offset += 100) {
      const page = await repos.campaigns.listByOrganization(organizationId, {
        limit: 100,
        offset,
      });
      for (const c of page.data) if (c.source === 'google_ads') names.set(c.id, c.name);
      if (page.data.length < 100 || offset + 100 >= page.total) return names;
    }
  }

  /**
   * Google Ads spend over the period from the stored daily figures. A day with no row had
   * no activity, so an account whose latest sync read its daily figures and found none
   * spent nothing. Null (unknown) when the latest sync did not succeed, so the figures
   * may be missing, or when there is no campaign to take the currency from.
   */
  async function adSpendFor(organizationId: string, connectionId: string, from: string) {
    const [latest] = await repos.syncRuns.latestByConnections([connectionId]).catch(() => []);
    if (latest?.status !== 'succeeded') return null;
    const [days, campaigns] = await Promise.all([
      repos.metricsDaily.listSince(organizationId, from),
      repos.campaigns.listByOrganization(organizationId, { limit: 100, offset: 0 }),
    ]);
    // One ad account per organization, so one currency.
    const currency = campaigns.data.find((c) => c.source === 'google_ads')?.currency;
    if (!currency) return null;
    return { micros: days.reduce((total, day) => total + day.cost_micros, 0), currency };
  }
}

export type BusinessService = ReturnType<typeof createBusinessService>;
