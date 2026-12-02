import { EmailError, type EmailMessage, type EmailSender } from './types';

/*
 * Resend's "Send Email" endpoint, called with fetch (no library). Checked against Resend's API
 * reference on 2026-12-01: POST https://api.resend.com/emails with `Authorization: Bearer`,
 * JSON `from`, `to` (a string or up to 50 strings), `subject`, `html`, `text`; the answer is
 * `{ "id": "…" }`. Every request must carry a User-Agent (without one Resend answers 403).
 * `Idempotency-Key` (at most 256 characters) is remembered for 24 hours.
 * Not stated on the page: the success status (any 2xx is taken as sent) and the shape of an
 * error body (so only a `message` string is read from it, when there is one).
 */
const ENDPOINT = 'https://api.resend.com/emails';
const MAX_RECIPIENTS = 50;
const TIMEOUT_MS = 10_000;

export function createResendSender({
  apiKey,
  from,
  fetch: fetchImpl = fetch,
}: {
  apiKey: string;
  /** "AdNest <notifications@example.com>", on a domain verified in Resend. */
  from: string;
  fetch?: typeof fetch;
}): EmailSender {
  return {
    provider: 'resend',
    async send(message: EmailMessage) {
      if (message.to.length === 0) throw new EmailError('The email has no recipient', 0);
      if (message.to.length > MAX_RECIPIENTS) {
        throw new EmailError(`The email has more than ${MAX_RECIPIENTS} recipients`, 0);
      }
      let response: Response;
      try {
        response = await fetchImpl(ENDPOINT, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'User-Agent': 'adnest-api/1.0',
            ...(message.idempotencyKey
              ? { 'Idempotency-Key': message.idempotencyKey.slice(0, 256) }
              : {}),
          },
          body: JSON.stringify({
            from,
            to: message.to,
            subject: message.subject,
            html: message.html,
            text: message.text,
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch {
        // The cause can carry the request, and with it the key: never passed on.
        throw new EmailError('The email service could not be reached', 0);
      }
      const body = (await response.json().catch(() => null)) as {
        id?: unknown;
        message?: unknown;
      } | null;
      if (!response.ok) {
        const said = typeof body?.message === 'string' ? `: ${body.message.slice(0, 300)}` : '';
        throw new EmailError(
          `The email service refused the email (${response.status})${said}`,
          response.status,
        );
      }
      return { id: typeof body?.id === 'string' ? body.id : null };
    },
  };
}
