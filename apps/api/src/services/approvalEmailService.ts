import type { Logger } from 'pino';
import type { ApprovalEmailStatus, UpdateApprovalEmailsInput } from '@adnest/shared';
import { buildApprovalSummary, SUMMARY_MAX_LINES } from '../email/approvalSummary';
import { EmailError, type EmailSender } from '../lib/email';
import { requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

/** At most one email per organization in this long. */
export const APPROVAL_EMAIL_EVERY_MS = 24 * 60 * 60 * 1000;
/** How often the worker looks for emails that are due. */
export const APPROVAL_EMAIL_SWEEP_MS = 60 * 60 * 1000;

export type ApprovalEmailDeps = {
  /** Absent: this server sends no email; the setting is still kept. */
  email?: EmailSender;
  /** The web app's address, for the link in the email. */
  webOrigin: string;
  logger: Pick<Logger, 'info' | 'warn'>;
  now?: () => number;
};

/**
 * The daily email to an organization's owners when changes are waiting for their approval:
 * one email listing what waits, sent only when something new has arrived since the last one
 * and at most once a day. On unless an owner switches it off. Sending is automatic work:
 * logged, not audited, and the addresses are never logged.
 */
export function createApprovalEmailService(
  repos: Pick<
    Repositories,
    'approvalEmails' | 'approvals' | 'profiles' | 'organizations' | 'auditLog'
  >,
  { email, webOrigin, logger, now = Date.now }: ApprovalEmailDeps,
) {
  return {
    /** Any member: whether the email is on, and when the last one went out. */
    async status(user: AuthUser): Promise<ApprovalEmailStatus> {
      const organizationId = requireOrganizationId(user);
      const settings = await repos.approvalEmails.find(organizationId);
      return {
        enabled: settings?.enabled ?? true,
        configured: Boolean(email),
        last_sent_at: settings?.last_sent_at ?? null,
      };
    },

    /** Owners only: switch the email on or off. */
    async update(user: AuthUser, input: UpdateApprovalEmailsInput): Promise<ApprovalEmailStatus> {
      const organizationId = requireOrgOwner(user);
      const settings = await repos.approvalEmails.setEnabled(
        organizationId,
        input.enabled,
        user.id,
      );
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: user.id,
        action: 'approval_emails.updated',
        target_type: 'organization',
        target_id: organizationId,
        metadata: { enabled: input.enabled },
      });
      return {
        enabled: settings.enabled,
        configured: Boolean(email),
        last_sent_at: settings.last_sent_at,
      };
    },

    /**
     * Sends every email that is due. Returns how many went out. Never throws: one
     * organization's failure is logged and the others still get theirs.
     */
    async sweep(): Promise<number> {
      if (!email) return 0;
      let sent = 0;
      let waiting: Awaited<ReturnType<typeof repos.approvals.pendingByOrganization>>;
      try {
        waiting = await repos.approvals.pendingByOrganization();
      } catch (error) {
        logger.warn({ err: error }, 'Could not read the waiting changes for the approval emails');
        return 0;
      }
      for (const entry of waiting) {
        const organizationId = entry.organization_id;
        try {
          const settings = await repos.approvalEmails.find(organizationId);
          if (settings && !settings.enabled) continue;
          const last = settings?.last_sent_at ?? null;
          // Only when something new has arrived since the last email, and a day has passed.
          if (last !== null && entry.newest_created_at <= last) continue;
          if (last !== null && now() - Date.parse(last) < APPROVAL_EMAIL_EVERY_MS) continue;

          const owners = await repos.profiles.listOwners(organizationId);
          const to = [...new Set(owners.map((owner) => owner.email).filter(Boolean))].slice(0, 50);
          if (to.length === 0) continue;

          // Taken before sending: of two workers at once, only one gets it.
          const sendingAt = new Date(now()).toISOString();
          const claimed = await repos.approvalEmails.claim(
            organizationId,
            new Date(now() - APPROVAL_EMAIL_EVERY_MS).toISOString(),
            sendingAt,
          );
          if (!claimed) continue;

          try {
            const [organization, page] = await Promise.all([
              repos.organizations.findById(organizationId),
              repos.approvals.listByOrganization(organizationId, {
                state: 'pending',
                limit: SUMMARY_MAX_LINES,
                offset: 0,
              }),
            ]);
            if (page.data.length === 0) {
              // Decided in the meantime: nothing to say. The next new request starts afresh.
              await repos.approvalEmails.restore(organizationId, last);
              continue;
            }
            const message = buildApprovalSummary({
              organizationName: organization?.name ?? '',
              requests: page.data,
              total: page.total,
              webOrigin,
            });
            await email.send({
              ...message,
              to,
              idempotencyKey: `approval-summary/${organizationId}/${sendingAt.slice(0, 10)}`,
            });
            sent += 1;
            logger.info(
              { organizationId, waiting: page.total, recipients: to.length },
              'Sent the approval email',
            );
          } catch (error) {
            // Not sent: given back, so the next sweep tries again.
            await repos.approvalEmails.restore(organizationId, last).catch(() => undefined);
            logger.warn(
              {
                organizationId,
                ...(error instanceof EmailError
                  ? { status: error.status, reason: error.message }
                  : { err: error }),
              },
              'The approval email could not be sent',
            );
          }
        } catch (error) {
          logger.warn({ err: error, organizationId }, 'The approval email could not be prepared');
        }
      }
      return sent;
    },
  };
}

export type ApprovalEmailService = ReturnType<typeof createApprovalEmailService>;
