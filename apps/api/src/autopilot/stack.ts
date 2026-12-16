import type { Logger } from 'pino';
import type { BusinessSummary } from '@adnest/shared';
import type { KeywordContext } from '../ai/keywords';
import { recordingAiRuns } from '../billing/aiContextRecording';
import { meteredAiRuns, type AiPrices } from '../billing/aiMetering';
import type { EntitlementService } from '../entitlements/service';
import type { AiClient } from '../lib/ai';
import type { Repositories } from '../repositories/types';
import { createAccountBrainService } from '../services/accountBrainService';
import { createAdDraftService } from '../services/adDraftService';
import { createBusinessService } from '../services/businessService';
import { createCampaignPlanService, type CampaignPlanDeps } from '../services/campaignPlanService';
import { createAutopilotWriter, type AutopilotWriter } from './writerService';

/**
 * Autopilot's writer with everything it writes through, built the same way for the API and
 * for the background worker: the ad-idea and campaign-plan services an owner's own requests
 * use (so the checks are the same), with every AI call recorded and costed as usual.
 * Without an AI model, or without Google Ads, it writes nothing.
 */
export function createWriterStack({
  repos,
  ai,
  aiPrices = new Map(),
  aiContextRecording = false,
  entitlements,
  logger,
  googleAds,
  business: businessOverride,
  now,
}: {
  repos: Repositories;
  ai: AiClient | null;
  aiPrices?: AiPrices;
  aiContextRecording?: boolean;
  entitlements: Pick<EntitlementService, 'forOrganization' | 'reserveFor'>;
  logger: Logger;
  /** The Google Ads reads the writing needs; absent on a server without Google Ads. */
  googleAds?: {
    keywordContext: (organizationId: string) => Promise<KeywordContext | null>;
    resolveLocations: NonNullable<CampaignPlanDeps['resolveLocations']>;
  } | null;
  /** The business summary; left out, it is read from AdNest's synced copies as usual. */
  business?: (organizationId: string) => Promise<BusinessSummary>;
  now?: () => number;
}): AutopilotWriter {
  if (!ai || !googleAds) return async () => 'none';
  const aiRepos = {
    ...repos,
    aiRuns: recordingAiRuns(
      meteredAiRuns(repos.aiRuns, { provider: ai.provider, prices: aiPrices }),
      repos.aiContexts,
      { enabled: aiContextRecording, logger },
    ),
  };
  const business = {
    summaryFor: businessOverride ?? createBusinessService(repos, now ? { now } : {}).summaryFor,
  };
  const adDrafts = createAdDraftService(aiRepos, {
    ai,
    keywords: googleAds.keywordContext,
    business: business.summaryFor,
    logger,
    now,
  });
  const campaignPlans = createCampaignPlanService(aiRepos, {
    ai,
    business: business.summaryFor,
    logger,
    now,
    // Flight Plan evidence. shortcut: no opportunities here (they need the audit and attention
    // services the API builds), add them if Autopilot's plans should cite the Opportunity Radar.
    brain: createAccountBrainService(repos, { logger, business: business.summaryFor }).brainFor,
    resolveLocations: googleAds.resolveLocations,
    canCreateCampaigns: async (organizationId) => {
      const { capabilities } = await entitlements.forOrganization(organizationId);
      return capabilities.has('CAMPAIGN_CREATION') && capabilities.has('GOOGLE_ADS_WRITE');
    },
  });
  return createAutopilotWriter(repos, {
    adDrafts,
    campaignPlans,
    entitlements,
    business: business.summaryFor,
    keywords: googleAds.keywordContext,
    logger,
    now,
  });
}
