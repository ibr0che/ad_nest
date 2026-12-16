import { SAMPLE_CAMPAIGN_SOURCE, type Campaign, type PaginationQuery } from '@adnest/shared';
import { notFound } from '../lib/errors';
import { requireOrganizationId } from '../lib/orgScope';
import type { NewCampaign, Page, Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

const micros = (units: number) => Math.round(units * 1_000_000);

/**
 * Made-up campaigns for trying the product before a real ad account can be connected.
 * They are stored with source "sample" and shown to customers as sample data.
 *
 * Each one is a different situation to look at (month-to-date figures):
 * - Brand search: the steady winner, close to its $50 daily budget at about $8 a conversion.
 * - Summer sale: the money pit, lots of clicks and spend but about $208 a conversion.
 * - Returning customers: paused although it was the cheapest at about $5.65 a conversion.
 * - New product launch: just started, no budget and no figures yet (shown as unknown).
 */
export const SAMPLE_CAMPAIGNS: NewCampaign[] = [
  {
    source: SAMPLE_CAMPAIGN_SOURCE,
    external_id: 'sample-1',
    name: 'Brand search',
    status: 'enabled',
    currency: 'USD',
    daily_budget_micros: micros(50),
    spend_month_micros: micros(958.4),
    clicks_month: 2310,
    conversions_month: 118,
  },
  {
    source: SAMPLE_CAMPAIGN_SOURCE,
    external_id: 'sample-2',
    name: 'Summer sale',
    status: 'enabled',
    currency: 'USD',
    daily_budget_micros: micros(120),
    spend_month_micros: micros(2286.3),
    clicks_month: 6940,
    conversions_month: 11,
  },
  {
    source: SAMPLE_CAMPAIGN_SOURCE,
    external_id: 'sample-3',
    name: 'Returning customers',
    status: 'paused',
    currency: 'USD',
    daily_budget_micros: micros(30),
    spend_month_micros: micros(214.8),
    clicks_month: 520,
    conversions_month: 38,
  },
  {
    source: SAMPLE_CAMPAIGN_SOURCE,
    external_id: 'sample-4',
    name: 'New product launch',
    status: 'enabled',
    currency: 'USD',
    daily_budget_micros: null,
    spend_month_micros: 0,
    clicks_month: 0,
    conversions_month: 0,
  },
];

export function createCampaignService(
  repos: Pick<Repositories, 'campaigns' | 'approvals' | 'organizations' | 'auditLog'>,
) {
  return {
    /** The caller's own organization's campaigns. */
    listCampaigns(user: AuthUser, page: PaginationQuery): Promise<Page<Campaign>> {
      return repos.campaigns.listByOrganization(requireOrganizationId(user), page);
    },

    async getCampaign(user: AuthUser, campaignId: string): Promise<Campaign> {
      const organizationId = requireOrganizationId(user);
      const campaign = await repos.campaigns.findById(campaignId);
      // Another organization's campaign is reported exactly like one that does not exist.
      if (!campaign || campaign.organization_id !== organizationId) {
        throw notFound('Campaign not found');
      }
      return campaign;
    },

    /**
     * Admin tool: gives an organization the sample campaigns, or resets them to
     * their starting values if it already has them. Other campaigns are untouched.
     */
    async loadSampleCampaigns(actor: AuthUser, organizationId: string): Promise<{ count: number }> {
      const organization = await repos.organizations.findById(organizationId);
      if (!organization) throw notFound('Organization not found');

      const count = await repos.campaigns.upsertMany(organizationId, SAMPLE_CAMPAIGNS);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'campaigns.sample_loaded',
        target_type: 'organization',
        target_id: organizationId,
        metadata: { name: organization.name, count },
      });
      return { count };
    },

    /**
     * Admin tool: takes the sample campaigns out of an organization, with everything about
     * them: their change requests (waiting and decided), and through the database's cascades
     * their figures, ad drafts, keywords, statuses and product links. Real campaigns are
     * untouched. The audit log keeps its entries (it is append-only).
     */
    async removeSampleCampaigns(
      actor: AuthUser,
      organizationId: string,
    ): Promise<{ count: number; requests: number }> {
      const organization = await repos.organizations.findById(organizationId);
      if (!organization) throw notFound('Organization not found');

      const samples = await repos.campaigns.listExternalIds(organizationId, SAMPLE_CAMPAIGN_SOURCE);
      // Requests first: deleting a campaign only clears their link, which would leave them
      // behind with no way to find them.
      const requests = await repos.approvals.deleteByCampaigns(
        organizationId,
        samples.map((sample) => sample.id),
      );
      await repos.campaigns.deleteBySource(organizationId, SAMPLE_CAMPAIGN_SOURCE);

      const count = samples.length;
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'campaigns.sample_removed',
        target_type: 'organization',
        target_id: organizationId,
        metadata: { name: organization.name, count, requests },
      });
      return { count, requests };
    },
  };
}

export type CampaignService = ReturnType<typeof createCampaignService>;
