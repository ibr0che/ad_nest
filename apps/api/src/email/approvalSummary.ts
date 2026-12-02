import type { ApprovalRequest } from '@adnest/shared';
import { describeRequest } from '../ai/outcome';

/*
 * The daily email telling an organization's owners that changes are waiting for their
 * approval. Pure: no I/O. Written by code from the waiting requests themselves; no model is
 * involved. Campaign names, keywords and ad lines in the descriptions were typed by people
 * (or written by a model), so every one is escaped before it goes into HTML.
 */

/** How many waiting changes are listed; the rest are counted. */
export const SUMMARY_MAX_LINES = 10;

const escapeHtml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** One line, with nothing that could break out of it or of the subject. */
const oneLine = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max);

const WHO: Record<ApprovalRequest['source'], string> = {
  person: 'Proposed by your team',
  ai: 'Proposed by AdNest’s AI',
  rule: 'Proposed by AdNest’s rules',
};

export type ApprovalSummaryEmail = { subject: string; html: string; text: string };

export function buildApprovalSummary(input: {
  organizationName: string;
  /** The waiting requests to list, newest first; at most SUMMARY_MAX_LINES are shown. */
  requests: ApprovalRequest[];
  /** How many are waiting in all. */
  total: number;
  /** The web app's address, e.g. https://app.example.com (no trailing slash needed). */
  webOrigin: string;
}): ApprovalSummaryEmail {
  const origin = input.webOrigin.replace(/\/+$/, '');
  const approvalsUrl = `${origin}/app/approvals`;
  const settingsUrl = `${origin}/settings/autopilot`;
  const total = Math.max(input.total, input.requests.length);
  const shown = input.requests.slice(0, SUMMARY_MAX_LINES);
  const more = total - shown.length;
  const organization = oneLine(input.organizationName, 120) || 'your business';

  const subject =
    total === 1
      ? '1 change is waiting for your approval in AdNest'
      : `${total} changes are waiting for your approval in AdNest`;
  const intro =
    total === 1
      ? `One change for ${organization} is waiting for your approval. Nothing is applied until you approve it.`
      : `${total} changes for ${organization} are waiting for your approval. Nothing is applied until you approve it.`;
  const lines = shown.map((request) => ({
    what: oneLine(describeRequest(request), 300),
    who: WHO[request.source],
  }));
  const moreLine =
    more > 0 ? `And ${more} more waiting ${more === 1 ? 'change' : 'changes'}.` : null;
  const off =
    'You get this email, at most once a day, because you are an owner on AdNest. Switch it off in AdNest under Settings, then Autopilot.';

  const text = [
    intro,
    '',
    ...lines.map((line) => `- ${line.what} (${line.who})`),
    ...(moreLine ? ['', moreLine] : []),
    '',
    `Review and approve: ${approvalsUrl}`,
    '',
    off,
    settingsUrl,
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#f4f4f5;font-family:Inter,Segoe UI,Arial,sans-serif;color:#18181b;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px;">
      <tr>
        <td style="padding:28px;">
          <p style="margin:0 0 16px;font-size:18px;font-weight:600;">AdNest</p>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.5;">${escapeHtml(intro)}</p>
          <ul style="margin:0 0 16px;padding-left:20px;font-size:14px;line-height:1.5;">
${lines
  .map(
    (line) =>
      `            <li style="margin-bottom:8px;">${escapeHtml(line.what)}<br /><span style="color:#71717a;font-size:12px;">${escapeHtml(line.who)}</span></li>`,
  )
  .join('\n')}
          </ul>
${moreLine ? `          <p style="margin:0 0 16px;font-size:14px;color:#52525b;">${escapeHtml(moreLine)}</p>\n` : ''}          <p style="margin:0 0 24px;">
            <a href="${escapeHtml(approvalsUrl)}" style="display:inline-block;padding:10px 18px;background:#18181b;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">Review and approve</a>
          </p>
          <p style="margin:0;font-size:12px;line-height:1.5;color:#71717a;">${escapeHtml(off)} <a href="${escapeHtml(settingsUrl)}" style="color:#71717a;">Open settings</a></p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, html, text };
}
