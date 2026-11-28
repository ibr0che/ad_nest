import type { ChangeAttempt } from '@adnest/shared';

/**
 * What one attempt to apply an approved change did in Google Ads, in plain words, and
 * whether it went well. From AdNest's record of attempts; nothing is guessed.
 */
export function describeAttempt(attempt: ChangeAttempt): {
  text: string;
  tone: 'good' | 'bad' | 'neutral';
} {
  switch (attempt.status) {
    case 'succeeded':
      if (attempt.already_applied) {
        return { text: 'Google Ads already had this value, so nothing was sent', tone: 'good' };
      }
      return attempt.verified
        ? { text: 'Applied in Google Ads and confirmed by reading it back', tone: 'good' }
        : { text: 'Sent to Google Ads, but not confirmed by reading it back', tone: 'bad' };
    case 'failed':
      return {
        text: attempt.error
          ? `Not applied: ${attempt.error}`
          : 'Not applied in Google Ads; no reason was recorded',
        tone: 'bad',
      };
    case 'abandoned':
      return {
        text: 'Stopped part-way. The next approval reads Google Ads first, so nothing is applied twice',
        tone: 'bad',
      };
    case 'executing':
      return { text: 'Being applied in Google Ads now', tone: 'neutral' };
  }
}
