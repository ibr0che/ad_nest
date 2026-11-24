import type { Logger } from 'pino';
import type { Campaign, CampaignStatus, Connection } from '@adnest/shared';
import { conflict } from '../lib/errors';
import { GoogleAdsError, type GoogleAdsClient } from '../lib/googleAds';
import { requireOrgOwner } from '../lib/orgScope';
import type { SecretBox } from '../lib/secretBox';
import type { CampaignPatch, NewCampaign, Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

const PROVIDER = 'google_ads';

/** Campaigns that still exist. Removed ones simply drop out of the sync. */
const CAMPAIGNS_QUERY = `
  SELECT campaign.id, campaign.name, campaign.status,
         campaign_budget.amount_micros, customer.currency_code
  FROM campaign
  WHERE campaign.status != 'REMOVED'`;

/**
 * This month's numbers. Asked separately: a query with a date range leaves out
 * campaigns that had no activity, and those must still be listed.
 */
const METRICS_QUERY = `
  SELECT campaign.id, metrics.cost_micros, metrics.clicks, metrics.conversions
  FROM campaign
  WHERE segments.date DURING THIS_MONTH`;

const budgetOfCampaignQuery = (campaignId: string) => `
  SELECT campaign.resource_name, campaign.campaign_budget
  FROM campaign
  WHERE campaign.id = ${campaignId}`;

export type GoogleAdsSyncDeps = {
  client: GoogleAdsClient;
  box: SecretBox;
  logger: Pick<Logger, 'warn'>;
  now?: () => number;
};

type Row = Record<string, Record<string, unknown> | undefined>;

/** Google sends 64-bit numbers as text. */
const toNumber = (value: unknown): number | null => {
  const number = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN;
  return Number.isFinite(number) ? number : null;
};

const toStatus = (value: unknown): CampaignStatus => {
  if (value === 'ENABLED') return 'enabled';
  if (value === 'REMOVED') return 'removed';
  // PAUSED, and anything Google adds later, is treated as not running.
  return 'paused';
};

/**
 * Reads campaigns from the connected Google Ads account into AdNest, and sends
 * approved changes back. The account, and the manager it is reached through, come
 * from the organization's own connection, never from a request.
 */
export function createGoogleAdsSyncService(
  repos: Pick<Repositories, 'connections' | 'campaigns' | 'auditLog'>,
  { client, box, logger, now = Date.now }: GoogleAdsSyncDeps,
) {
  /** Everything needed to call Google for one organization's chosen account. */
  async function sessionFor(organizationId: string) {
    const connection = await repos.connections.findByProvider(organizationId, PROVIDER);
    if (!connection) throw conflict('Google Ads is not connected');
    if (!connection.external_account_id) {
      throw conflict('Choose which Google Ads account to use on the Connections page first');
    }
    const stored = await repos.connections.getCredentials(connection.id);
    if (!stored) throw conflict('Google Ads needs to be connected again');
    const { refresh_token } = JSON.parse(box.decrypt(stored)) as { refresh_token?: string };
    if (!refresh_token) throw conflict('Google Ads needs to be connected again');

    let accessToken: string;
    try {
      accessToken = await client.refreshAccessToken(refresh_token);
    } catch (error) {
      // 400/401: access was withdrawn, or the stored sign-in expired.
      if (error instanceof GoogleAdsError && (error.status === 400 || error.status === 401)) {
        await repos.connections.setStatus(connection.id, 'error');
        throw conflict('Google Ads access has expired or was removed. Connect it again.');
      }
      throw error;
    }
    return {
      connection,
      target: {
        accessToken,
        customerId: connection.external_account_id,
        loginCustomerId: connection.login_account_id,
      },
    };
  }

  async function syncConnection(
    connection: Connection,
    target: Parameters<GoogleAdsClient['search']>[0],
  ) {
    const [campaignRows, metricRows] = await Promise.all([
      client.search(target, CAMPAIGNS_QUERY) as Promise<Row[]>,
      client.search(target, METRICS_QUERY) as Promise<Row[]>,
    ]);

    // One row per campaign and day: add the days up.
    const metrics = new Map<string, { cost: number; clicks: number; conversions: number }>();
    for (const row of metricRows) {
      const id = String(row.campaign?.id ?? '');
      const total = metrics.get(id) ?? { cost: 0, clicks: 0, conversions: 0 };
      total.cost += toNumber(row.metrics?.costMicros) ?? 0;
      total.clicks += toNumber(row.metrics?.clicks) ?? 0;
      total.conversions += toNumber(row.metrics?.conversions) ?? 0;
      metrics.set(id, total);
    }

    const campaigns: NewCampaign[] = campaignRows.flatMap((row) => {
      const id = row.campaign?.id;
      const name = row.campaign?.name;
      if ((typeof id !== 'string' && typeof id !== 'number') || typeof name !== 'string') return [];
      const totals = metrics.get(String(id));
      const currency = row.customer?.currencyCode;
      return [
        {
          source: PROVIDER,
          external_id: String(id),
          name,
          status: toStatus(row.campaign?.status),
          currency: typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) ? currency : 'USD',
          daily_budget_micros: toNumber(row.campaignBudget?.amountMicros) || null,
          spend_month_micros: Math.round(totals?.cost ?? 0),
          clicks_month: Math.round(totals?.clicks ?? 0),
          // Google reports fractional conversions; AdNest keeps whole ones.
          conversions_month: Math.round(totals?.conversions ?? 0),
        },
      ];
    });

    const startedAt = new Date(now()).toISOString();
    await repos.campaigns.upsertMany(connection.organization_id, campaigns, startedAt);
    await repos.campaigns.deleteStale(connection.organization_id, PROVIDER, startedAt);
    await repos.connections.markSynced(connection.id, startedAt);
    return campaigns.length;
  }

  return {
    /** Copies the account's campaigns into AdNest. Owners only; nothing is written to Google. */
    async syncCampaigns(actor: AuthUser): Promise<{ count: number }> {
      const organizationId = requireOrgOwner(actor);
      const { connection, target } = await sessionFor(organizationId);
      const count = await syncConnection(connection, target);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'connection.synced',
        target_type: 'connection',
        target_id: connection.id,
        metadata: { provider: PROVIDER, campaigns: count },
      });
      return { count };
    },

    /**
     * Applies an approved change to the real campaign in Google Ads. Called before
     * AdNest's own record is changed, so a refusal by Google leaves both untouched.
     */
    async pushCampaignChange(campaign: Campaign, patch: CampaignPatch): Promise<void> {
      const { target } = await sessionFor(campaign.organization_id);
      try {
        const [row] = (await client.search(
          target,
          budgetOfCampaignQuery(campaign.external_id),
        )) as Row[];
        const campaignResource = row?.campaign?.resourceName;
        if (typeof campaignResource !== 'string') {
          throw conflict('This campaign no longer exists in Google Ads. Sync and try again.');
        }

        if (patch.status !== undefined) {
          await client.mutate(target, 'campaigns', [
            {
              update: { resourceName: campaignResource, status: patch.status.toUpperCase() },
              updateMask: 'status',
            },
          ]);
        }
        if (patch.daily_budget_micros !== undefined) {
          const budgetResource = row?.campaign?.campaignBudget;
          if (typeof budgetResource !== 'string') {
            throw conflict('This campaign has no budget in Google Ads that can be changed.');
          }
          await client.mutate(target, 'campaignBudgets', [
            {
              update: {
                resourceName: budgetResource,
                amountMicros: String(patch.daily_budget_micros),
              },
              updateMask: 'amount_micros',
            },
          ]);
        }
      } catch (error) {
        if (error instanceof GoogleAdsError) {
          logger.warn(
            { err: error, campaign: campaign.external_id },
            'Google Ads refused a change',
          );
          throw conflict('Google Ads did not accept this change. Nothing was changed.');
        }
        throw error;
      }
    },
  };
}

export type GoogleAdsSyncService = ReturnType<typeof createGoogleAdsSyncService>;
