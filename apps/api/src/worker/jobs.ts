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
import { createWorker, type JobHandler } from './runner';
import { createApprovalService } from '../services/approvalService';
import { createAutopilotService, type AutopilotRunner } from '../autopilot/service';

const MINUTE_MS = 60_000;

export type BackgroundDeps = {
  repos: Repositories;
  logger: Logger;
  env: Pick<Env, 'GOOGLE_ADS_SYNC_INTERVAL_MINUTES' | 'SHOPIFY_SYNC_INTERVAL_MINUTES'>;
  googleAds?: Omit<GoogleAdsSyncDeps, 'logger'>;
  shopify?: Omit<ShopifyDeps, 'logger'>;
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
}: BackgroundDeps): Partial<Record<JobKind, JobHandler>> {
  const handlers: Partial<Record<JobKind, JobHandler>> = {};

  if (googleAds && env.GOOGLE_ADS_SYNC_INTERVAL_MINUTES > 0) {
    // Autopilot after the rules, through the same approval path as an owner's approval.
    let runAutopilot: AutopilotRunner = async () => 0;
    const sync = createGoogleAdsSyncService(repos, {
      ...googleAds,
      logger,
      afterRules: (organizationId) => runAutopilot(organizationId),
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
        return partialError ? { status: 'retry', error: partialError } : { status: 'done' };
      },
    };
  }

  if (shopify && env.SHOPIFY_SYNC_INTERVAL_MINUTES > 0) {
    const service = createShopifyService(repos, { ...shopify, logger });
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

  return handlers;
}

/** Builds the worker with every job this server can run, and starts it. Returns `stop`. */
export function startBackgroundWorker(deps: BackgroundDeps): () => Promise<void> {
  const worker = createWorker({
    repos: deps.repos,
    logger: deps.logger,
    handlers: createJobHandlers(deps),
    now: deps.now,
  });
  return worker.start();
}
