import type { Env } from '../../config/env';
import { createResendSender } from './resend';
import type { EmailSender } from './types';

export { EmailError, type EmailMessage, type EmailSender } from './types';
export { createResendSender } from './resend';

/**
 * The email service, when RESEND_API_KEY and EMAIL_FROM are both set (`config/env.ts` refuses
 * one without the other). Absent: AdNest sends no email of its own.
 */
export function createEmailSenderFromEnv(
  env: Pick<Env, 'RESEND_API_KEY' | 'EMAIL_FROM'>,
): EmailSender | undefined {
  return env.RESEND_API_KEY && env.EMAIL_FROM
    ? createResendSender({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM })
    : undefined;
}
