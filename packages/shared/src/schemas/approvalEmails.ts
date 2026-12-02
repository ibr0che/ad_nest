import { z } from 'zod';
import { timestampSchema } from './common';

/**
 * GET /org/approval-emails. AdNest's daily email to an organization's owners when changes
 * are waiting for their approval. Any member may read it.
 */
export const approvalEmailStatusSchema = z.object({
  /** Whether the owners want the email. On unless an owner switched it off. */
  enabled: z.boolean(),
  /** Whether this server can send email at all; false: nothing is sent whatever `enabled` says. */
  configured: z.boolean(),
  /** When the last one was sent; null when none has been. */
  last_sent_at: timestampSchema.nullable(),
});
export type ApprovalEmailStatus = z.infer<typeof approvalEmailStatusSchema>;

/** PUT /org/approval-emails. Owners only. */
export const updateApprovalEmailsSchema = z.object({ enabled: z.boolean() }).strict();
export type UpdateApprovalEmailsInput = z.infer<typeof updateApprovalEmailsSchema>;
