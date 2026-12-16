import type { Logger } from 'pino';
import type { Env } from '../config/env';
import type { Repositories, JobKind } from '../repositories/types';
import {
  createGoogleAdsSyncService,
  syncErrorMessage,
  type GoogleAdsSyncDeps,
} from '../services/googleAdsSyncService';
import {
  createShopifyService,
  shopifySyncErrorMessage,
  type ShopifyDeps,
} from '../services/shopifyService';
import {
  createStripeService,
  stripeSyncErrorMessage,
  type StripeDeps,
} from '../services/stripeService';
import { createWorker, type JobHandler } from './runner';
import { createDecisionOutcomeService } from '../services/decisionOutcomeService';
import { createApprovalService } from '../services/approvalService';
import { createAutopilotService, type AutopilotRunner } from '../autopilot/service';
import type { EmailSender } from '../lib/email';
import type { AiClient } from '../lib/ai';
import type { AiPrices } from '../billing/aiMetering';
import { createEntitlementService } from '../entitlements/service';
import { createWriterStack } from '../autopilot/stack';
import {
  APPROVAL_EMAIL_SWEEP_MS,
  createApprovalEmailService,
} from '../services/approvalEmailService';

const MINUTE_MS = 60_000;

export type BackgroundDeps = {
  repos: Repositories;
  logger: Logger;
  env: Pick<
    Env,
    | 'GOOGLE_ADS_SYNC_INTERVAL_MINUTES'
    | 'SHOPIFY_SYNC_INTERVAL_MINUTES'
    | 'STRIPE_SYNC_INTERVAL_MINUTES'
  >;
  googleAds?: Omit<GoogleAdsSyncDeps, 'logger'>;
  shopify?: Omit<ShopifyDeps, 'logger'>;
  stripe?: StripeDeps;
  /** The AI model, for Autopilot's writing; absent, the worker writes nothing. */
  ai?: { ai: AiClient };
  aiPrices?: AiPrices;
  aiContextRecording?: boolean;
  /** The email service; absent, no approval emails are sent. */
  email?: EmailSender;
  /** The web app's address, for links in emails. */
  webOrigin?: string;
  now?: () => number;
};

/**
 * The jobs this server can run: one per connector that is configured and has an interval
 * above 0. Each takes the organization from the job row and reads that organization's
 * own connection; nothing else.
 */
export function createJobHandlers({
  repos,
  logger,
  env,
  googleAds,
  shopify,
  stripe,
  ai,
  aiPrices,
  aiContextRecording,
  now,
}: BackgroundDeps): Partial<Record<JobKind, JobHandler>> {
  const handlers: Partial<Record<JobKind, JobHandler>> = {};
  // What follows a sync once the rules have looked: Autopilot's budget changes, then its
  // writing. Bound below when Google Ads is configured; a store sync uses the same.
  let afterSync: (organizationId: string) => Promise<unknown> = async () => undefined;

  if (googleAds && env.GOOGLE_ADS_SYNC_INTERVAL_MINUTES > 0) {
    // Autopilot after the rules, through the same approval path as an owner's approval.
    let runAutopilot: AutopilotRunner = async () => 0;
    const sync = createGoogleAdsSyncService(repos, {
      ...googleAds,
      logger,
      afterRules: (organizationId) => afterSync(organizationId),
    });
    const approvals = createApprovalService(
      repos,
      { google_ads: sync.pushCampaignChange },
      { google_ads: sync.pushKeywordChange },
      {
        logger,
        adPushers: { google_ads: sync.pushAdCreate },
        createCampaign: sync.pushCampaignCreate,
      },
    );
    runAutopilot = createAutopilotService(repos).createRunner(approvals, logger);
    // No one is waiting on a background sync, so the writing is finished inside the job.
    const runWriter = createWriterStack({
      repos,
      ai: ai?.ai ?? null,
      aiPrices,
      aiContextRecording,
      entitlements: createEntitlementService(repos, { logger, now }),
      logger,
      googleAds: sync,
      now,
    });
    afterSync = async (organizationId) => {
      await runAutopilot(organizationId);
      await runWriter(organizationId);
    };
    const outcomes = createDecisionOutcomeService(repos, { logger, now });
    handlers['google_ads.sync'] = {
      provider: 'google_ads',
      intervalMs: env.GOOGLE_ADS_SYNC_INTERVAL_MINUTES * MINUTE_MS,
      describe: syncErrorMessage,
      async run(job) {
        const connection = await repos.connections.findByProvider(
          job.organization_id,
          'google_ads',
        );
        if (!connection) return { status: 'gone' };
        // Not ready (no account chosen yet), or needs connecting again: a sync would only
        // fail until the owner acts, and the Connections page already says so.
        if (!connection.external_account_id || connection.status !== 'connected') {
          return { status: 'done' };
        }
        const { partialError } = await sync.syncAutomatically(job.organization_id);
        // Decision memory: performance after applied changes, now that the figures are in.
        try {
          await outcomes.measureDue(job.organization_id);
        } catch (error) {
          logger.error({ err: error }, 'Could not measure decision outcomes');
        }
        return partialError ? { status: 'retry', error: partialError } : { status: 'done' };
      },
    };
  }

  if (shopify && env.SHOPIFY_SYNC_INTERVAL_MINUTES > 0) {
    const service = createShopifyService(repos, {
      ...shopify,
      logger,
      afterRules: (organizationId) => afterSync(organizationId),
    });
    handlers['shopify.sync'] = {
      provider: 'shopify',
      intervalMs: env.SHOPIFY_SYNC_INTERVAL_MINUTES * MINUTE_MS,
      describe: shopifySyncErrorMessage,
      async run(job) {
        const connection = await repos.connections.findByProvider(job.organization_id, 'shopify');
        if (!connection) return { status: 'gone' };
        const result = await service.syncAutomatically(job.organization_id);
        // A part that failed is retried, unless only connecting the store again can fix it
        // (orders not granted): the Connections page says so, and retrying would not help.
        return result?.partialError && !result.needsReconnect
          ? { status: 'retry', error: result.partialError }
          : { status: 'done' };
      },
    };
  }

  if (stripe && env.STRIPE_SYNC_INTERVAL_MINUTES > 0) {
    const service = createStripeService(repos, stripe, { logger, now });
    handlers['stripe.sync'] = {
      provider: 'stripe',
      intervalMs: env.STRIPE_SYNC_INTERVAL_MINUTES * MINUTE_MS,
      describe: stripeSyncErrorMessage,
      async run(job) {
        const connection = await repos.connections.findByProvider(job.organization_id, 'stripe');
        if (!connection) return { status: 'gone' };
        const result = await service.syncAutomatically(job.organization_id);
        return result?.partialError
          ? { status: 'retry', error: result.partialError }
          : { status: 'done' };
      },
    };
  }

  return handlers;
}

/** Builds the worker with every job this server can run, and starts it. Returns `stop`. */
export function startBackgroundWorker(deps: BackgroundDeps): () => Promise<void> {
  const worker = createWorker({
    repos: deps.repos,
    logger: deps.logger,
    handlers: createJobHandlers(deps),
    now: deps.now,
    periodic: deps.email
      ? [
          {
            name: 'approval emails',
            everyMs: APPROVAL_EMAIL_SWEEP_MS,
            run: createApprovalEmailService(deps.repos, {
              email: deps.email,
              webOrigin: deps.webOrigin ?? 'http://localhost:5173',
              logger: deps.logger,
              now: deps.now,
            }).sweep,
          },
        ]
      : [],
  });
  return worker.start();
}
