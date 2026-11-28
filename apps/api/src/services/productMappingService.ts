import type { Logger } from 'pino';
import { matchProducts, type CampaignFacts } from '../metrics/productMapping';
import type { Repositories } from '../repositories/types';

/** Days of Google product figures whose product ids count as evidence. */
export const MAPPING_EVIDENCE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export type ProductMappingRepos = Pick<
  Repositories,
  | 'campaigns'
  | 'products'
  | 'productVariants'
  | 'productMetricsDaily'
  | 'campaignLandingPages'
  | 'productMappings'
>;

/**
 * Works out again which Google Ads campaigns advertise which store products, from what
 * AdNest has synced from both, and stores the links with their evidence. Called after a
 * Google Ads sync and after a store sync. Returns how many links it stored.
 */
export async function refreshProductMappings(
  repos: ProductMappingRepos,
  organizationId: string,
  now: () => number = Date.now,
): Promise<number> {
  const today = now();
  const since = isoDate(today - (MAPPING_EVIDENCE_DAYS - 1) * DAY_MS);
  const [campaigns, products, variants, days, landingPages] = await Promise.all([
    googleCampaigns(repos, organizationId),
    repos.products.listCatalog(organizationId, 'shopify'),
    repos.productVariants.listWithProducts(organizationId),
    repos.productMetricsDaily.listSince(organizationId, since),
    repos.campaignLandingPages.listByOrganization(organizationId),
  ]);

  const seen = new Set<string>();
  const items = days.flatMap((day) => {
    const key = `${day.campaign_id}|${day.item_id}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ campaign_id: day.campaign_id, item_id: day.item_id }];
  });
  const links =
    campaigns.length === 0 || products.length === 0
      ? []
      : matchProducts({ campaigns, products, variants, items, landingPages });
  await repos.productMappings.replaceAll(organizationId, links, new Date(today).toISOString());
  return links.length;
}

/** The same, for after a sync: a failure is logged and never fails the sync. */
export async function refreshProductMappingsQuietly(
  repos: ProductMappingRepos,
  organizationId: string,
  logger: Pick<Logger, 'warn'>,
  now?: () => number,
): Promise<void> {
  try {
    await refreshProductMappings(repos, organizationId, now);
  } catch (error) {
    logger.warn({ err: error, organizationId }, 'Product links could not be worked out');
  }
}

async function googleCampaigns(
  repos: ProductMappingRepos,
  organizationId: string,
): Promise<CampaignFacts[]> {
  const found: CampaignFacts[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await repos.campaigns.listByOrganization(organizationId, { limit: 100, offset });
    for (const campaign of page.data) {
      if (campaign.source === 'google_ads') found.push({ id: campaign.id, name: campaign.name });
    }
    if (page.data.length < 100 || offset + 100 >= page.total) return found;
  }
}
