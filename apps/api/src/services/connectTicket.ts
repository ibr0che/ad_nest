import type { ConnectFinishProvider } from '@adnest/shared';
import type { SecretBox } from '../lib/secretBox';

const TICKET_LIFETIME_MS = 5 * 60 * 1000;
/** Longer than any code or state a provider sends; anything beyond is dropped. */
const MAX_FIELD_LENGTH = 4096;

/** What a provider put on its redirect to the callback. */
export type ConnectQuery = { code?: string; state?: string; error?: string };

export type ConnectTicket = ConnectQuery & {
  provider: ConnectFinishProvider;
  /**
   * Shopify only: the whole query string as it arrived, because Shopify signs all of it and
   * the signature is checked when the connection is finished.
   */
  rawQuery?: string;
};

type Stored = ConnectTicket & { kind: 'connect_ticket'; expiresAt: number };

const field = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' && value.length <= MAX_FIELD_LENGTH ? value : undefined;

/**
 * A provider's redirect arrives at a public callback as a plain browser navigation, with no
 * AdNest sign-in on it. The callback therefore stores nothing: it seals what the provider
 * sent into a short-lived ticket and hands it to the web app, which finishes the connection
 * through a signed-in route. That route checks the signed-in person is the one who started
 * the connection, so a connect link approved in somebody else's browser links nothing.
 */
export function createConnectTickets(box: SecretBox, now: () => number = Date.now) {
  return {
    issue(
      provider: ConnectFinishProvider,
      query: Partial<Record<keyof ConnectQuery | 'rawQuery', unknown>>,
    ): string {
      const ticket: Stored = {
        kind: 'connect_ticket',
        provider,
        code: field(query.code),
        state: field(query.state),
        error: field(query.error),
        rawQuery: field(query.rawQuery),
        expiresAt: now() + TICKET_LIFETIME_MS,
      };
      return box.encrypt(JSON.stringify(ticket));
    },

    /** Null for anything not sealed by this server as a ticket, or past its time. */
    read(raw: string): ConnectTicket | null {
      try {
        const ticket = JSON.parse(box.decrypt(raw)) as Partial<Stored>;
        if (
          ticket.kind !== 'connect_ticket' ||
          (ticket.provider !== 'google_ads' &&
            ticket.provider !== 'shopify' &&
            ticket.provider !== 'tiktok' &&
            ticket.provider !== 'meta' &&
            ticket.provider !== 'stripe') ||
          typeof ticket.expiresAt !== 'number' ||
          ticket.expiresAt < now()
        ) {
          return null;
        }
        return {
          provider: ticket.provider,
          code: field(ticket.code),
          state: field(ticket.state),
          error: field(ticket.error),
          rawQuery: field(ticket.rawQuery),
        };
      } catch {
        return null;
      }
    },
  };
}

export type ConnectTickets = ReturnType<typeof createConnectTickets>;
