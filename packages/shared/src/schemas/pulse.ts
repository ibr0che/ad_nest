import { z } from 'zod';
import { AUDIT_REVIEW } from './accountAudit';
import { approvalRequestSchema } from './approval';
import { attentionItemSchema } from './attention';
import { timestampSchema } from './common';

/**
 * One line of the Pulse in plain words, written by code from AdNest's own figures. `good`
 * worked, `neutral` is news, `warning` is worth a look.
 */
export const pulseLineSchema = z.object({
  tone: z.enum(['good', 'neutral', 'warning']),
  title: z.string(),
  detail: z.string().nullable(),
  /** Where its Review link goes; null when there is nothing to open. */
  review: z.enum(AUDIT_REVIEW).nullable(),
  campaign_id: z.string().nullable(),
});
export type PulseLine = z.infer<typeof pulseLineSchema>;

const weekSchema = z.object({
  from: z.string(),
  to: z.string(),
  spend_micros: z.number().int(),
  conversions: z.number(),
});

/**
 * GET /org/pulse. Any member. The Overview's answers to six questions, worked out by code
 * from the same services the Overview already uses (performance, Attention, audit,
 * approvals). Built on request and never stored. Nothing here is written by a model.
 */
export const pulseSchema = z.object({
  generated_at: timestampSchema,
  has_google_ads: z.boolean(),
  /** True when the figures include sample campaigns' made-up days. */
  includes_samples: z.boolean(),
  currency: z.string().nullable(),
  /** 1. How are my ads doing? The last complete week against the one before. */
  doing: z.object({
    verdict: z.enum(['better', 'steady', 'worse', 'unknown']),
    headline: z.string(),
    this_week: weekSchema.nullable(),
    last_week: weekSchema.nullable(),
  }),
  /** 2. What changed? Biggest moves first. */
  changed: z.array(pulseLineSchema),
  /** 3. What worked? */
  worked: z.array(pulseLineSchema),
  /** 4. What needs attention? The Attention list, most important first. */
  attention: z.array(attentionItemSchema),
  /** 5. What is AdNest recommending? The audit's problems, most important first. */
  recommending: z.array(pulseLineSchema),
  /** Whether Google Ads can see sales or leads at all. */
  tracking: z.object({
    status: z.enum(['working', 'not_working', 'unknown']),
    detail: z.string(),
  }),
  /** Campaign health, by count. */
  campaigns: z.object({
    running: z.number().int(),
    paused: z.number().int(),
    not_serving: z.number().int(),
  }),
  /** 6. What requires my approval? */
  approvals_waiting: z.number().int(),
  /** Recent changes an owner or Autopilot approved, newest first. */
  recent_actions: z.array(approvalRequestSchema),
});
export type Pulse = z.infer<typeof pulseSchema>;
