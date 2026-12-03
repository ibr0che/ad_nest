import { createHash } from 'node:crypto';
import type { EventAttribution, InboundEventInput } from '@adnest/shared';
import { badRequest } from '../lib/errors';
import type { NewExternalEvent } from '../repositories/types';

const MICROS_PER_UNIT = 1_000_000n;
/** An event may be dated a little ahead (clocks differ), never further than this. */
export const MAX_FUTURE_MS = 24 * 60 * 60 * 1000;

const PLAIN_DECIMAL = /^(\d+)(?:\.(\d+))?$/;

/**
 * A decimal amount in the currency's main unit as integer micros, without floating point:
 * the digits are read as text. A number is first written out the way JavaScript prints it;
 * one that prints with an exponent (too small or too large) is refused.
 */
export function amountToMicros(amount: string | number): number {
  const text = typeof amount === 'number' ? String(amount) : amount.trim();
  const match = PLAIN_DECIMAL.exec(text);
  if (!match) throw badRequest('amount: must be a plain decimal number such as 49.90');
  const whole = match[1] ?? '0';
  const fraction = match[2] ?? '';
  if (fraction.length > 6) throw badRequest('amount: at most 6 decimal places');
  if (whole.length > 12) throw badRequest('amount: too large');
  const micros = BigInt(whole) * MICROS_PER_UNIT + BigInt(fraction.padEnd(6, '0'));
  if (micros > BigInt(Number.MAX_SAFE_INTEGER)) throw badRequest('amount: too large');
  return Number(micros);
}

/** A one-way hash of the sending tool's customer id, different for every organization. */
export function hashCustomerRef(organizationId: string, customerRef: string): string {
  return createHash('sha256').update(`${organizationId}:${customerRef}`, 'utf8').digest('hex');
}

export type NormalizeContext = {
  organizationId: string;
  /** The connection the event arrived with. */
  oauthGrantId: string | null;
  /** This organization's Google Ads campaigns: AdNest's id and Google's. */
  googleCampaigns: Array<{ id: string; external_id: string }>;
  now: number;
};

/**
 * An event as it is stored, from what was sent and nothing else. Pure.
 *
 * Attribution is never guessed: `campaign` only when the Google campaign id sent is exactly
 * one of this organization's synced Google Ads campaigns; otherwise `click_id` with a
 * gclid, `utm` with any utm field, else `none`. Campaign names and utm text are never
 * matched against anything.
 */
export function normalizeEvent(
  input: InboundEventInput,
  context: NormalizeContext,
): NewExternalEvent {
  if (input.amount !== undefined && input.currency === undefined) {
    throw badRequest('currency: required with amount');
  }
  const amountMicros = input.amount === undefined ? null : amountToMicros(input.amount);

  let occurredAt = new Date(context.now).toISOString();
  if (input.occurred_at !== undefined) {
    const at = Date.parse(input.occurred_at);
    if (Number.isNaN(at)) throw badRequest('occurred_at: not a valid date and time');
    if (at > context.now + MAX_FUTURE_MS) {
      throw badRequest('occurred_at: cannot be more than 24 hours in the future');
    }
    occurredAt = new Date(at).toISOString();
  }

  const sent = input.attribution ?? {};
  const campaign =
    sent.google_campaign_id === undefined
      ? undefined
      : context.googleCampaigns.find((c) => c.external_id === sent.google_campaign_id);
  const hasUtm =
    sent.utm_source !== undefined ||
    sent.utm_medium !== undefined ||
    sent.utm_campaign !== undefined;
  const attribution: EventAttribution = campaign
    ? 'campaign'
    : sent.gclid !== undefined
      ? 'click_id'
      : hasUtm
        ? 'utm'
        : 'none';

  return {
    organization_id: context.organizationId,
    oauth_grant_id: context.oauthGrantId,
    type: input.type,
    source_app: input.source_app,
    external_id: input.external_id,
    occurred_at: occurredAt,
    amount_micros: amountMicros,
    currency: input.currency ?? null,
    quantity: input.quantity ?? null,
    sku: input.sku ?? null,
    title: input.title ?? null,
    customer_hash:
      input.customer_ref === undefined
        ? null
        : hashCustomerRef(context.organizationId, input.customer_ref),
    attribution,
    campaign_id: campaign?.id ?? null,
    google_campaign_id: sent.google_campaign_id ?? null,
    gclid: sent.gclid ?? null,
    utm_source: sent.utm_source ?? null,
    utm_medium: sent.utm_medium ?? null,
    utm_campaign: sent.utm_campaign ?? null,
  };
}
