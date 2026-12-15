import type {
  BusinessProfile,
  BusinessProfileResponse,
  BusinessSummary,
  UpdateBusinessProfileInput,
} from '@adnest/shared';
import { badRequest } from '../lib/errors';
import { requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import { fetchPageText } from '../lib/webpage';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

type FromStore = BusinessProfileResponse['from_store'];
type Missing = BusinessProfileResponse['missing'];

/** What an organization has before an owner answers anything. */
export function emptyProfile(organizationId: string): BusinessProfile {
  return {
    organization_id: organizationId,
    business_type: null,
    industry: null,
    website: null,
    website_text: null,
    website_read_at: null,
    offering: null,
    target_customer: null,
    primary_goal: null,
    conversion_definition: null,
    locations_served: [],
    currency: 'USD',
    monthly_ad_budget_micros: null,
    average_order_value_micros: null,
    gross_margin_pct: null,
    customer_lifetime_value_micros: null,
    seasonality: null,
    competitors: [],
    updated_by: null,
    updated_at: null,
  };
}

const ANSWER_FIELDS = [
  'business_type',
  'industry',
  'website',
  'offering',
  'target_customer',
  'primary_goal',
  'conversion_definition',
  'locations_served',
  'currency',
  'monthly_ad_budget_micros',
  'average_order_value_micros',
  'gross_margin_pct',
  'customer_lifetime_value_micros',
  'seasonality',
  'competitors',
] as const satisfies ReadonlyArray<keyof UpdateBusinessProfileInput>;

/** Order value and margin as the connected store shows them over 30 days. Pure. */
export function storeFigures(summary: BusinessSummary | null): FromStore {
  if (!summary?.has_store) return null;
  const sales = summary.product_sales_micros;
  const contribution = summary.estimated_contribution_micros;
  return {
    currency: summary.currency,
    period: { from: summary.period.from, to: summary.period.to },
    orders: summary.orders,
    average_order_value_micros: summary.orders > 0 ? Math.round(sales / summary.orders) : null,
    gross_margin_pct:
      contribution !== null && sales > 0 ? Math.round((contribution / sales) * 100) : null,
  };
}

/**
 * The answers that would change AdNest's advice and are not known yet, most important first.
 * Pure. Never asks for what the store already shows.
 */
export function missingAnswers(profile: BusinessProfile, fromStore: FromStore): Missing {
  const missing: Missing = [];
  const online =
    profile.business_type === 'online_store' || profile.primary_goal === 'online_sales';
  if (!profile.business_type) {
    missing.push({
      field: 'business_type',
      why: 'An online store and a local service need differently built campaigns.',
    });
  }
  if (!profile.primary_goal) {
    missing.push({
      field: 'primary_goal',
      why: 'The goal decides what counts as a result and which bidding fits.',
    });
  }
  if (!profile.offering && !fromStore) {
    missing.push({
      field: 'offering',
      why: 'Keywords and ads come from what you sell, and no store is connected to show it.',
    });
  }
  if (profile.locations_served.length === 0) {
    missing.push({
      field: 'locations_served',
      why: 'Ads should only show where you can sell or serve.',
    });
  }
  if (profile.monthly_ad_budget_micros === null) {
    missing.push({
      field: 'monthly_ad_budget_micros',
      why: 'How many campaigns make sense, and their daily budgets, depend on it.',
    });
  }
  if (
    !profile.conversion_definition &&
    (profile.primary_goal === 'leads' ||
      profile.primary_goal === 'phone_calls' ||
      profile.primary_goal === 'store_visits')
  ) {
    missing.push({
      field: 'conversion_definition',
      why: 'AdNest needs to know what counts as a lead or call to judge campaigns.',
    });
  }
  if (
    online &&
    profile.average_order_value_micros === null &&
    !fromStore?.average_order_value_micros
  ) {
    missing.push({
      field: 'average_order_value_micros',
      why: 'It shows how much a sale can afford to cost in ads.',
    });
  }
  if (profile.gross_margin_pct === null && fromStore?.gross_margin_pct == null) {
    missing.push({
      field: 'gross_margin_pct',
      why: 'Without it AdNest cannot tell whether ads pay for themselves.',
    });
  }
  return missing;
}

export function createBusinessProfileService(
  repos: Pick<Repositories, 'businessProfiles' | 'auditLog'>,
  deps: {
    summaryFor?: (organizationId: string) => Promise<BusinessSummary>;
    fetchPage?: (address: string) => Promise<string>;
  } = {},
) {
  const fetchPage = deps.fetchPage ?? fetchPageText;
  async function read(organizationId: string): Promise<BusinessProfile> {
    return (
      (await repos.businessProfiles.findByOrganization(organizationId)) ??
      emptyProfile(organizationId)
    );
  }

  /** The profile, what the store shows and what is still missing. */
  async function responseFor(organizationId: string): Promise<BusinessProfileResponse> {
    const profile = await read(organizationId);
    // The store's figures are a help, not a requirement: the profile loads without them.
    const summary = deps.summaryFor
      ? await deps.summaryFor(organizationId).catch(() => null)
      : null;
    const fromStore = storeFigures(summary);
    return { profile, from_store: fromStore, missing: missingAnswers(profile, fromStore) };
  }

  return {
    responseFor,

    /** The caller's own organization's profile. Every member may read it. */
    getProfile(user: AuthUser): Promise<BusinessProfileResponse> {
      return responseFor(requireOrganizationId(user));
    },

    /** Replaces the profile. Owners only; recorded with the names of the answers changed. */
    async updateProfile(
      actor: AuthUser,
      input: UpdateBusinessProfileInput,
    ): Promise<BusinessProfileResponse> {
      // The organization comes from the caller's profile, never from the request.
      const organizationId = requireOrgOwner(actor);
      const current = await read(organizationId);
      const changed = ANSWER_FIELDS.filter(
        (field) => JSON.stringify(current[field]) !== JSON.stringify(input[field]),
      );
      if (changed.length > 0) {
        // Text read from the old address would describe the wrong site.
        const websiteChanged = changed.includes('website');
        await repos.businessProfiles.upsert(
          organizationId,
          websiteChanged ? { ...input, website_text: null, website_read_at: null } : input,
          actor.id,
        );
        // Only the names of what changed: the answers themselves stay in the profile.
        await repos.auditLog.insert({
          organization_id: organizationId,
          actor_id: actor.id,
          action: 'business_profile.updated',
          target_type: 'business_profile',
          target_id: organizationId,
          metadata: { changed },
        });
      }
      return responseFor(organizationId);
    },

    /** Reads the saved website once and keeps its text for the AI. Owners only; audited. */
    async readWebsite(actor: AuthUser): Promise<BusinessProfileResponse> {
      const organizationId = requireOrgOwner(actor);
      const { website } = await read(organizationId);
      if (!website) throw badRequest('Save your website address first.');
      const text = await fetchPage(website);
      await repos.businessProfiles.saveWebsiteText(organizationId, text, new Date().toISOString());
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'business_profile.website_read',
        target_type: 'business_profile',
        target_id: organizationId,
        metadata: {},
      });
      return responseFor(organizationId);
    },
  };
}

export type BusinessProfileService = ReturnType<typeof createBusinessProfileService>;
