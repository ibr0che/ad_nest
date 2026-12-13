import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The Stripe calls the API makes to read a customer's own Stripe account (docs read
 * 2026-12-12). Read only, and nothing to do with billing AdNest's customers.
 *  - Connect OAuth with scope `read_only` is refused for new platforms, so this is a Stripe
 *    App with `stripe_api_access_type: "oauth"`: what it may read is in the app's manifest,
 *    and no scope is sent.
 *  - Authorize: https://marketplace.stripe.com/oauth/v2/authorize?client_id&redirect_uri&state.
 *    The links for testing the app are other addresses, shown in the Dashboard. A refusal
 *    comes back as ?error=access_denied.
 *  - Token: POST /v1/oauth/token, Basic auth with the platform's secret key as the user name,
 *    form body grant_type=authorization_code&code (single use, 5 minutes) or
 *    grant_type=refresh_token&refresh_token -> access_token (1 hour), refresh_token (1 year,
 *    replaced by every refresh: the old one stops working), livemode, stripe_user_id (acct_…).
 *  - Reads: the access token is the API key. Lists are newest first, 100 rows a page at most,
 *    followed with starting_after = the last row's id while has_more is true.
 *    balance_transactions is Stripe's ledger: payments, refunds, disputes and fees.
 *  - Uninstall: GET /v1/apps/installs?app&status=installed, then POST
 *    /v1/apps/installs/:id/uninstall, with the platform's key and a Stripe-Account header.
 *  - Errors: { error, error_description } from the token endpoint, otherwise
 *    { error: { type, code, message } }. 429 rate limited; 401, or 403 `account_invalid`,
 *    access withdrawn; any other 403 a missing permission.
 *  - Webhooks: see verifyStripeSignature. A live endpoint also receives test events, and an
 *    event can arrive twice or out of order.
 */

const API_BASE = 'https://api.stripe.com';
/** Sent on every read, so the account's own default version never changes an answer. */
const API_VERSION = '2026-11-18.endive';
const DEFAULT_AUTHORIZE_URL = 'https://marketplace.stripe.com/oauth/v2/authorize';
const TIMEOUT_MS = 15_000;
const PAGE_SIZE = '100';

/** A Stripe account id. */
export const STRIPE_ACCOUNT_ID = /^acct_[A-Za-z0-9]{1,64}$/;
// The patterns the database checks (migration 20270107000001_stripe_connections.sql).
const TRANSACTION_ID = /^txn_[A-Za-z0-9_]{1,250}$/;
const OBJECT_ID = /^[A-Za-z0-9_-]{1,255}$/;
const CATEGORY = /^[a-z_]{1,60}$/;
const SUBSCRIPTION_STATUS = /^[a-z_]{1,40}$/;

const MAX_SIGNATURE_HEADER = 4096;
const MAX_SIGNATURES = 5;
/** How far a webhook's time may be from this server's, as Stripe's own libraries allow. */
export const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

/**
 * What a refusal means. `invalid_grant`: the refresh token is dead. `unauthorized`: the
 * access token was not accepted. `withdrawn`: Stripe says the account took the access away.
 */
export type StripeErrorKind =
  | 'invalid_grant'
  | 'unauthorized'
  | 'withdrawn'
  | 'permission'
  | 'rate_limited'
  | 'unreachable'
  | 'failed';

/**
 * Something Stripe refused or answered unexpectedly. It carries AdNest's own label and
 * Stripe's short type and code only: never Stripe's message, a token, a code or a key.
 * `httpStatus` is not called `status`, which the error handler would answer a request with.
 */
export class StripeError extends Error {
  constructor(
    message: string,
    public readonly kind: StripeErrorKind,
    public readonly httpStatus?: number,
    public readonly type?: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'StripeError';
  }
}

export type StripeTokens = {
  accessToken: string;
  refreshToken: string;
};

export type StripeGrant = StripeTokens & { accountId: string; livemode: boolean };

/** Which page of a list, and which access token reads it. Times in unix seconds. */
type PageInput = { accessToken: string; cursor: string | null };
type RangeInput = PageInput & { from: number; to: number };
export type StripePage<T> = { rows: T[]; nextCursor: string | null };

export type StripeTransactionRow = {
  id: string;
  category: string;
  currency: string;
  amountMinor: number;
  feeMinor: number;
  /** Unix seconds. */
  created: number;
  customerId: string | null;
  /** The payment's ids (payment intent, charge), to find the invoice it paid. */
  paymentIds: string[];
};

/** A payment that paid a subscription's invoice. */
export type StripeInvoicePaymentRow = { paymentIds: string[]; subscriptionId: string };

export type StripeSubscriptionRow = { id: string; status: string; started: number };

type Json = Record<string, unknown>;
const object = (value: unknown): Json =>
  typeof value === 'object' && value !== null ? (value as Json) : {};
const matching = (value: unknown, pattern: RegExp): string | null =>
  typeof value === 'string' && pattern.test(value) ? value : null;
/** An id that arrives either as text or as the whole (expanded) object. */
const idOf = (value: unknown): string | null =>
  matching(typeof value === 'string' ? value : object(value).id, OBJECT_ID);
const ids = (...values: unknown[]): string[] =>
  values.map(idOf).filter((id): id is string => id !== null);

/**
 * Whether a webhook was sent by Stripe. The `Stripe-Signature` header is `t=<unix
 * seconds>,v1=<signature>` with several `v1` while a secret is being replaced; each is an
 * HMAC-SHA256 (hex) of `<t>.<raw body>` keyed with the endpoint's whsec_ secret. `now` is in
 * milliseconds; an old or future `t` is refused, so a captured webhook cannot be replayed.
 */
export function verifyStripeSignature(
  raw: Buffer,
  header: string | undefined,
  secret: string,
  now: number,
): boolean {
  if (!header || header.length > MAX_SIGNATURE_HEADER) return false;
  let time: string | null = null;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const at = part.indexOf('=');
    const key = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (key === 't') time = value;
    if (key === 'v1' && /^[0-9a-f]{64}$/.test(value) && signatures.length < MAX_SIGNATURES) {
      signatures.push(value);
    }
  }
  if (time === null || !/^\d{1,12}$/.test(time)) return false;
  if (Math.abs(Math.floor(now / 1000) - Number(time)) > WEBHOOK_TOLERANCE_SECONDS) return false;
  const expected = createHmac('sha256', secret).update(`${time}.`).update(raw).digest();
  return signatures.some((signature) => timingSafeEqual(Buffer.from(signature, 'hex'), expected));
}

export type StripeClient = ReturnType<typeof createStripeClient>;

export function createStripeClient(options: {
  clientId: string;
  /** The platform's own key (sk_ or rk_). Its mode is the mode of everything here. */
  secretKey: string;
  webhookSecret?: string;
  /** The Stripe App's id (app_…); without it an app cannot be uninstalled from here. */
  appId?: string;
  authorizeUrl?: string;
  fetch?: typeof fetch;
}) {
  const doFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));

  async function call(
    what: string,
    path: string,
    init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: URLSearchParams },
  ): Promise<Json> {
    let response: Response;
    try {
      response = await doFetch(`${API_BASE}${path}`, {
        ...init,
        headers: { 'Stripe-Version': API_VERSION, ...init.headers },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      // The cause is dropped on purpose: only say that Stripe was not reached.
      throw new StripeError(`${what} failed: Stripe could not be reached`, 'unreachable');
    }
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) throw refusal(what, response.status, object(body).error);
    if (typeof body !== 'object' || body === null) throw unexpected(what, response.status);
    return body as Json;
  }

  const unexpected = (what: string, httpStatus?: number) =>
    new StripeError(`${what} returned an unexpected response`, 'failed', httpStatus);

  function refusal(what: string, status: number, error: unknown): StripeError {
    const word = (value: unknown) => matching(value, /^[a-z_]{1,64}$/) ?? undefined;
    const type = word(object(error).type);
    // The token endpoint's `error` is the code itself.
    const code = word(typeof error === 'string' ? error : object(error).code);
    const kind: StripeErrorKind =
      code === 'invalid_grant'
        ? 'invalid_grant'
        : status === 429
          ? 'rate_limited'
          : code === 'account_invalid'
            ? 'withdrawn'
            : status === 401
              ? 'unauthorized'
              : status === 403
                ? 'permission'
                : status >= 500
                  ? 'unreachable'
                  : 'failed';
    return new StripeError(`${what} was refused`, kind, status, type, code);
  }

  async function token(what: string, params: Record<string, string>): Promise<Json> {
    return call(what, '/v1/oauth/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${options.secretKey}:`).toString('base64')}`,
      },
      body: new URLSearchParams(params),
    });
  }

  function tokensOf(what: string, body: Json): StripeTokens {
    const { access_token, refresh_token } = body;
    if (typeof access_token !== 'string' || !access_token) throw unexpected(what);
    if (typeof refresh_token !== 'string' || !refresh_token) throw unexpected(what);
    return { accessToken: access_token, refreshToken: refresh_token };
  }

  /** One page of a list. `parse` answers null for a row that is left out. */
  async function page<T>(
    what: string,
    path: string,
    { accessToken, cursor }: PageInput,
    params: Record<string, string>,
    parse: (row: Json) => T | null,
  ): Promise<StripePage<T>> {
    const query = new URLSearchParams({ limit: PAGE_SIZE, ...params });
    if (cursor) query.set('starting_after', cursor);
    const body = await call(what, `${path}?${query}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!Array.isArray(body.data)) throw unexpected(what);
    const data = body.data.map(object);
    let nextCursor: string | null = null;
    if (body.has_more === true) {
      const last = data.at(-1)?.id;
      // Without a cursor the rest of the list would be missing without anyone noticing.
      if (typeof last !== 'string' || last === cursor) throw unexpected(what);
      nextCursor = last;
    }
    return { rows: data.map(parse).filter((row): row is T => row !== null), nextCursor };
  }

  const created = ({ from, to }: RangeInput) => ({
    'created[gte]': String(from),
    'created[lt]': String(to),
  });

  return {
    /** Whether the platform's key is a live one. Accounts connected in test mode are not. */
    livemode: /^(sk|rk)_live_/.test(options.secretKey),

    /** Stripe's page where the owner allows the app. */
    authorizeUrl(input: { redirectUri: string; state: string }): string {
      const url = new URL(options.authorizeUrl ?? DEFAULT_AUTHORIZE_URL);
      // A link copied from the Dashboard can bring its own parameters: only ours are sent.
      url.hash = '';
      url.search = new URLSearchParams({
        client_id: options.clientId,
        redirect_uri: input.redirectUri,
        state: input.state,
      }).toString();
      return url.toString();
    },

    /** Swaps the redirect's code for tokens. The code works once, so this is never retried. */
    async exchangeCode(code: string): Promise<StripeGrant> {
      const what = 'Exchanging the Stripe code';
      const body = await token(what, { grant_type: 'authorization_code', code });
      const accountId = matching(body.stripe_user_id, STRIPE_ACCOUNT_ID);
      if (!accountId || typeof body.livemode !== 'boolean') throw unexpected(what);
      return { ...tokensOf(what, body), accountId, livemode: body.livemode };
    },

    /** New tokens for a refresh token, which stops working. */
    async refresh(refreshToken: string): Promise<StripeTokens> {
      const what = 'Refreshing the Stripe sign-in';
      return tokensOf(
        what,
        await token(what, { grant_type: 'refresh_token', refresh_token: refreshToken }),
      );
    },

    /** Uninstalls the app on an account. Does nothing without the app's id. */
    async uninstall(accountId: string): Promise<void> {
      if (!options.appId) return;
      const headers = {
        Authorization: `Bearer ${options.secretKey}`,
        'Stripe-Account': accountId,
      };
      const query = new URLSearchParams({ app: options.appId, status: 'installed', limit: '1' });
      const installs = await call('Finding the Stripe app install', `/v1/apps/installs?${query}`, {
        method: 'GET',
        headers,
      });
      const install = idOf(Array.isArray(installs.data) ? installs.data[0] : null);
      if (!install) return;
      await call('Uninstalling the Stripe app', `/v1/apps/installs/${install}/uninstall`, {
        method: 'POST',
        headers,
      });
    },

    /** Balance transactions created from `from` up to (not including) `to`. */
    balanceTransactions(input: RangeInput): Promise<StripePage<StripeTransactionRow>> {
      const what = 'Reading Stripe balance transactions';
      return page(
        what,
        '/v1/balance_transactions',
        input,
        { ...created(input), 'expand[]': 'data.source' },
        (row) => {
          const id = matching(row.id, TRANSACTION_ID);
          if (!id) return null;
          const category = matching(row.reporting_category, CATEGORY);
          const currency =
            typeof row.currency === 'string' && /^[A-Za-z]{3}$/.test(row.currency)
              ? row.currency.toUpperCase()
              : null;
          const { amount, fee } = row;
          // Leaving a row out would make the totals wrong without anyone noticing.
          if (
            !category ||
            !currency ||
            !Number.isSafeInteger(amount) ||
            !Number.isSafeInteger(fee) ||
            !Number.isSafeInteger(row.created)
          ) {
            throw unexpected(what);
          }
          // Only a payment's source is a charge; a refund's or payout's is something else.
          const source = object(row.source);
          const charge = source.object === 'charge' ? source : {};
          return {
            id,
            category,
            currency,
            amountMinor: amount as number,
            feeMinor: fee as number,
            created: row.created as number,
            customerId: idOf(charge.customer),
            paymentIds: ids(charge.payment_intent, charge.id),
          };
        },
      );
    },

    /** Paid invoice payments created in the period whose invoice is a subscription's. */
    invoicePayments(input: RangeInput): Promise<StripePage<StripeInvoicePaymentRow>> {
      return page(
        'Reading Stripe invoice payments',
        '/v1/invoice_payments',
        input,
        { status: 'paid', ...created(input), 'expand[]': 'data.invoice' },
        (row) => {
          const payment = object(row.payment);
          const parent = object(object(row.invoice).parent);
          const subscriptionId = idOf(object(parent.subscription_details).subscription);
          return subscriptionId
            ? { subscriptionId, paymentIds: ids(payment.payment_intent, payment.charge) }
            : null;
        },
      );
    },

    /** The account's subscriptions; Stripe leaves canceled ones out. */
    subscriptions(input: PageInput): Promise<StripePage<StripeSubscriptionRow>> {
      const what = 'Reading Stripe subscriptions';
      return page(what, '/v1/subscriptions', input, {}, (row) => {
        const id = matching(row.id, OBJECT_ID);
        if (!id) return null;
        const status = matching(row.status, SUBSCRIPTION_STATUS);
        if (!status || !Number.isSafeInteger(row.start_date)) throw unexpected(what);
        return { id, status, started: row.start_date as number };
      });
    },

    /** Whether a webhook's raw body was signed by Stripe. False without a webhook secret. */
    verifyWebhook(raw: Buffer, header: string | undefined, now: number): boolean {
      return options.webhookSecret
        ? verifyStripeSignature(raw, header, options.webhookSecret, now)
        : false;
    },
  };
}
