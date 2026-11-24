import { z } from 'zod';
import { amountMicrosSchema, currencyCodeSchema } from './budget';
import { campaignStatusSchema } from './campaign';
import { paginationQuerySchema, timestampSchema, uuidSchema } from './common';

export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected'] as const;
export const approvalStatusSchema = z.enum(APPROVAL_STATUSES);
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;

export const APPROVAL_KINDS = ['campaign.set_daily_budget', 'campaign.set_status'] as const;
export const approvalKindSchema = z.enum(APPROVAL_KINDS);
export type ApprovalKind = z.infer<typeof approvalKindSchema>;

/** The statuses a change may ask for. Removing a campaign is not something to propose. */
const proposableStatusSchema = z.enum(['enabled', 'paused']);

const noteSchema = z.string().trim().min(1).max(500);

/** A proposed change to a campaign, waiting for (or after) an owner's decision. */
export const approvalRequestSchema = z.object({
  id: uuidSchema,
  organization_id: uuidSchema,
  /** Null if the campaign has since been deleted; `campaign_name` keeps the history readable. */
  campaign_id: uuidSchema.nullable(),
  campaign_name: z.string(),
  kind: approvalKindSchema,
  /** The change itself: one of the two fields, matching `kind`. */
  proposed: z.object({
    daily_budget_micros: z.number().int().optional(),
    status: proposableStatusSchema.optional(),
  }),
  /** The campaign's values when the change was proposed. */
  previous: z.object({
    daily_budget_micros: z.number().int().nullable(),
    status: campaignStatusSchema,
    currency: currencyCodeSchema,
  }),
  note: z.string().nullable(),
  status: approvalStatusSchema,
  requested_by: uuidSchema.nullable(),
  decided_by: uuidSchema.nullable(),
  decided_at: timestampSchema.nullable(),
  decision_note: z.string().nullable(),
  created_at: timestampSchema,
});
export type ApprovalRequest = z.infer<typeof approvalRequestSchema>;

/** POST /org/approvals. Any member may propose; the organization comes from their profile. */
export const createApprovalSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('campaign.set_daily_budget'),
      campaign_id: uuidSchema,
      daily_budget_micros: amountMicrosSchema,
      note: noteSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('campaign.set_status'),
      campaign_id: uuidSchema,
      status: proposableStatusSchema,
      note: noteSchema.optional(),
    })
    .strict(),
]);
export type CreateApprovalInput = z.infer<typeof createApprovalSchema>;

/** POST /org/approvals/:id/decision. Owners only. */
export const decideApprovalSchema = z
  .object({ decision: z.enum(['approve', 'reject']), note: noteSchema.optional() })
  .strict();
export type DecideApprovalInput = z.infer<typeof decideApprovalSchema>;

/** GET /org/approvals. `state` narrows to what is waiting or what has been decided. */
export const approvalListQuerySchema = paginationQuerySchema.extend({
  state: z.enum(['pending', 'decided']).optional(),
});
export type ApprovalListQuery = z.infer<typeof approvalListQuerySchema>;

export const approvalIdParamsSchema = z.object({ id: uuidSchema });
