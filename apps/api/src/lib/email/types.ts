/**
 * The contract every email service implements. The rest of the app knows only this file (and
 * the index): nothing outside `lib/email` imports a provider.
 *
 * AdNest sends plain notices only: a few lines and a link back to the app. Never a figure
 * from an ad account beyond what the approval list already shows, never a secret.
 */
export type EmailMessage = {
  /** At most 50 addresses (Resend's limit); every recipient sees the others. */
  to: string[];
  subject: string;
  html: string;
  text: string;
  /**
   * The same key within a day sends the email once, however often it is tried (a retry
   * after a lost answer must not send a second copy).
   */
  idempotencyKey?: string;
};

export type EmailSender = {
  /** The service's name, for the start-up log. */
  provider: string;
  /** Sends one email. Throws EmailError when the service refuses or cannot be reached. */
  send(message: EmailMessage): Promise<{ id: string | null }>;
};

/** Why an email was not sent. `message` is safe to log; it never holds the API key. */
export class EmailError extends Error {
  constructor(
    message: string,
    /** The service's HTTP status; 0 when it could not be reached. */
    public readonly status: number,
  ) {
    super(message);
    this.name = 'EmailError';
  }
}
