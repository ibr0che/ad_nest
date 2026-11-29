import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Stripe, for subscriptions only: checking a webhook's signature and reading a subscription.
 * No Stripe library: two small calls, like lib/shopify.ts. Checked against docs.stripe.com on
 * 2026-11-28 (webhooks "Verify manually", the Subscription object, the changelog).
 *
 * The API version is pinned so the subscription's shape does not change under AdNest. From
 * 2025-03-31.basil the billing period is on each subscription item
 * (`items.data[].current_period_start` / `_end`), not on the subscription.
 */
export const STRIPE_API_VERSION = '2025-03-31.basil';
const API_BASE = 'https://api.stripe.com/v1';

/** How old a signed webhook may be, as Stripe's own libraries default to. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

/** The parts of a subscription AdNest reads. Everything else is ignored. */
export type StripeSubscription = {
  id: string;
  customer: string;
  status: string;
  cancel_at_period_end: boolean;
  cancel_at: number | null;
  ended_at: number | null;
  metadata: Record<string, string>;
  items: Array<{
    price_id: string;
    current_period_start: number | null;
    current_period_end: number | null;
  }>;
};

export class StripeError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'StripeError';
  }
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Reads the fields AdNest uses from Stripe's JSON; null when it is not a subscription. */
export function parseSubscription(json: unknown): StripeSubscription | null {
  if (!json || typeof json !== 'object') return null;
  const o = json as Record<string, unknown>;
  // `customer` is an id unless expanded; AdNest never expands it, but accepts both.
  const customer =
    typeof o.customer === 'string'
      ? o.customer
      : typeof (o.customer as { id?: unknown } | null)?.id === 'string'
        ? (o.customer as { id: string }).id
        : null;
  if (o.object !== 'subscription' || typeof o.id !== 'string' || !customer) return null;
  if (typeof o.status !== 'string') return null;
  const rawItems = (o.items as { data?: unknown } | null)?.data;
  const items = (Array.isArray(rawItems) ? rawItems : []).flatMap((item) => {
    const i = (item ?? {}) as Record<string, unknown>;
    const priceId = (i.price as { id?: unknown } | null)?.id;
    if (typeof priceId !== 'string') return [];
    return [
      {
        price_id: priceId,
        current_period_start: asNumber(i.current_period_start),
        current_period_end: asNumber(i.current_period_end),
      },
    ];
  });
  const metadata: Record<string, string> = {};
  if (o.metadata && typeof o.metadata === 'object') {
    for (const [key, value] of Object.entries(o.metadata)) {
      if (typeof value === 'string') metadata[key] = value;
    }
  }
  return {
    id: o.id,
    customer,
    status: o.status,
    cancel_at_period_end: o.cancel_at_period_end === true,
    cancel_at: asNumber(o.cancel_at),
    ended_at: asNumber(o.ended_at),
    metadata,
    items,
  };
}

/**
 * Checks the `Stripe-Signature` header: `t=<unix seconds>,v1=<signature>[,v1=...]`. The
 * signed text is `<t>.<raw body>`, HMAC-SHA256 with the endpoint's signing secret, as hex.
 * Only `v1` counts (other schemes are ignored); one matching `v1` is enough (there are
 * several while a secret is being rolled); a timestamp more than the tolerance away from
 * now is refused, so an old delivery cannot be replayed.
 */
export function verifyStripeSignature(
  rawBody: Buffer,
  header: string | undefined,
  secret: string,
  nowSeconds: number,
  toleranceSeconds = SIGNATURE_TOLERANCE_SECONDS,
): boolean {
  if (!header) return false;
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key === 't' && /^\d{1,12}$/.test(value)) timestamp = Number(value);
    else if (key === 'v1' && /^[0-9a-f]{64}$/i.test(value)) signatures.push(value.toLowerCase());
  }
  if (timestamp === null || signatures.length === 0) return false;
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest();
  return signatures.some((signature) => {
    const given = Buffer.from(signature, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

export type StripeClient = ReturnType<typeof createStripeClient>;

export function createStripeClient({
  secretKey,
  webhookSecret,
  fetch: fetchImpl = fetch,
}: {
  secretKey: string;
  webhookSecret: string;
  fetch?: typeof fetch;
}) {
  return {
    verifyWebhook(rawBody: Buffer, header: string | undefined, nowSeconds: number): boolean {
      return verifyStripeSignature(rawBody, header, webhookSecret, nowSeconds);
    },

    /** The subscription as it is now, or null when Stripe has no such subscription. */
    async getSubscription(id: string): Promise<StripeSubscription | null> {
      if (!/^sub_[A-Za-z0-9]{1,250}$/.test(id)) return null;
      let response: Response;
      try {
        response = await fetchImpl(`${API_BASE}/subscriptions/${encodeURIComponent(id)}`, {
          headers: {
            Authorization: `Bearer ${secretKey}`,
            'Stripe-Version': STRIPE_API_VERSION,
          },
          signal: AbortSignal.timeout(10_000),
        });
      } catch (error) {
        throw new StripeError(
          `Stripe could not be reached: ${error instanceof Error ? error.message : 'unknown error'}`,
          0,
        );
      }
      if (response.status === 404) return null;
      if (!response.ok) {
        // Stripe's error message, never the key.
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: unknown };
        } | null;
        const message =
          typeof body?.error?.message === 'string' ? body.error.message : response.statusText;
        throw new StripeError(
          `Stripe refused to read the subscription: ${message}`,
          response.status,
        );
      }
      const subscription = parseSubscription(await response.json());
      if (!subscription)
        throw new StripeError('Stripe sent something that is not a subscription', 502);
      return subscription;
    },

    /**
     * A Stripe-hosted Checkout page for one subscription (docs.stripe.com, Create a Checkout
     * Session, checked 2026-11-29). `client_reference_id` is the organization: the
     * `checkout.session.completed` webhook links the new customer to it. Either an existing
     * customer or the owner's email is sent, never both (using both is not documented).
     */
    async createCheckoutSession(input: {
      priceId: string;
      organizationId: string;
      customerId: string | null;
      email: string | null;
      successUrl: string;
      cancelUrl: string;
    }): Promise<{ id: string; url: string }> {
      const params: Record<string, string> = {
        mode: 'subscription',
        'line_items[0][price]': input.priceId,
        'line_items[0][quantity]': '1',
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        client_reference_id: input.organizationId,
        'metadata[organization_id]': input.organizationId,
      };
      if (input.customerId) params.customer = input.customerId;
      else if (input.email) params.customer_email = input.email;
      const body = await post('/checkout/sessions', params, 'create a checkout page');
      const id = (body as { id?: unknown }).id;
      const url = stripeUrl((body as { url?: unknown }).url);
      if (typeof id !== 'string' || !url) {
        throw new StripeError('Stripe sent a checkout page without an address', 502);
      }
      return { id, url };
    },

    /**
     * Stripe's customer portal for an existing customer: change plan (when the portal's
     * product catalog lists the prices), update the card, see invoices, cancel.
     */
    async createPortalSession(input: {
      customerId: string;
      returnUrl: string;
    }): Promise<{ url: string }> {
      const body = await post(
        '/billing_portal/sessions',
        { customer: input.customerId, return_url: input.returnUrl },
        'open the billing portal',
      );
      const url = stripeUrl((body as { url?: unknown }).url);
      if (!url) throw new StripeError('Stripe sent a portal session without an address', 502);
      return { url };
    },
  };

  /** A POST with form parameters, as Stripe's API takes them. Stripe's message on failure. */
  async function post(path: string, params: Record<string, string>, what: string) {
    let response: Response;
    try {
      response = await fetchImpl(`${API_BASE}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Stripe-Version': STRIPE_API_VERSION,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams(params).toString(),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error) {
      throw new StripeError(
        `Stripe could not be reached: ${error instanceof Error ? error.message : 'unknown error'}`,
        0,
      );
    }
    const body = (await response.json().catch(() => null)) as {
      error?: { message?: unknown };
    } | null;
    if (!response.ok) {
      const message =
        typeof body?.error?.message === 'string' ? body.error.message : response.statusText;
      throw new StripeError(`Stripe could not ${what}: ${message}`, response.status);
    }
    return body ?? {};
  }
}

/** An address on Stripe's own site over https, or null: AdNest only sends people there. */
export function stripeUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === 'https:' &&
    (url.hostname === 'stripe.com' || url.hostname.endsWith('.stripe.com'))
    ? url.toString()
    : null;
}
