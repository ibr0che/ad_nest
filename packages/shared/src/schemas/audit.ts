import { z } from 'zod';
import { paginationQuerySchema, timestampSchema, uuidSchema } from './common';

export const AUDIT_ACTIONS = [
  'user.role_changed',
  'user.disabled',
  'user.enabled',
  'user.invited',
  'user.org_role_changed',
  'organization.created',
  'organization.deleted',
  'budget.updated',
  'campaigns.sample_loaded',
  'campaigns.sample_removed',
  'approval.requested',
  'approval.approved',
  'approval.rejected',
  'user.removed_from_org',
  'user.profile_updated',
  'user.avatar_updated',
  'user.avatar_removed',
  'user.deleted',
  'organization.renamed',
  'organization.business_setup_completed',
  'connection.connected',
  'connection.account_selected',
  'connection.disconnected',
  'connection.synced',
  'ai.suggestions_requested',
  'ai.request_sent',
  'ai.chat_saved',
  'ai.chat_cleared',
  'ai.saved_chats_deleted',
  'ai.chat_created',
  'ai.chat_moved',
  'ai.chat_archived',
  'ai.chat_restored',
  'ai.folder_created',
  'ai.folder_renamed',
  'ai.folder_deleted',
  'ai.folder_memory_separated',
  'ai.folder_memory_shared',
  'ad_drafts.generated',
  'ad_draft.discarded',
  'landing_pages.generated',
  'landing_page.discarded',
  'business_profile.updated',
  'business_profile.website_read',
  'market_research.refreshed',
  'campaign_plan.generated',
  'campaign_plan.discarded',
  'campaign_plan.edited',
  'subscription.updated',
  'billing.checkout_started',
  'billing.portal_opened',
  'autopilot.updated',
  'approval_emails.updated',
  'entitlement_override.added',
  'entitlement_override.removed',
  // No longer written: uploading Meta / TikTok reports was removed (2026-12-01). The names
  // stay so that entries already in the log (it is append-only) still read properly.
  'ad_report.uploaded',
  'ad_report.removed',
  'ai_context_recording.updated',
  'zapier.connected',
  'zapier.connection_revoked',
  'zapier.disconnected',
] as const;
export const auditActionSchema = z.enum(AUDIT_ACTIONS);
export type AuditAction = z.infer<typeof auditActionSchema>;

export const auditLogEntrySchema = z.object({
  id: uuidSchema,
  organization_id: uuidSchema.nullable(),
  actor_id: uuidSchema.nullable(),
  action: z.string(),
  target_type: z.string(),
  target_id: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  created_at: timestampSchema,
  /**
   * On an organization's Activity list only: who acted, when it was not someone on the team
   * now. AdNest staff (an admin) or a former member; nothing else about them is shared.
   */
  actor_kind: z.enum(['admin', 'former_member']).nullable().optional(),
});
export type AuditLogEntry = z.infer<typeof auditLogEntrySchema>;

/**
 * GET /admin/audit-log: a page of the log, optionally only what AdNest's admins did
 * (`admins`) or only what customers did themselves (`customers`).
 */
export const adminAuditLogQuerySchema = paginationQuerySchema.extend({
  by: z.enum(['admins', 'customers']).optional(),
});
export type AdminAuditLogQuery = z.infer<typeof adminAuditLogQuerySchema>;

/** What the API writes; id and created_at are set by the database. */
export type NewAuditLogEntry = {
  organization_id: string | null;
  actor_id: string;
  action: AuditAction;
  target_type: string;
  target_id: string | null;
  metadata: Record<string, unknown>;
};
