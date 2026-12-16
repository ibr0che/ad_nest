import { z } from 'zod';
import {
  capabilitySchema,
  limitKeySchema,
  operatingModeSchema,
  planIdSchema,
} from './entitlements';
import { timestampSchema, uuidSchema } from './common';

/**
 * The most an automatic budget change may move a budget, in percent. Autopilot's own limits
 * can only be lower: AdNest's change policy allows 20% per change for everyone.
 */
export const AUTOPILOT_MAX_CHANGE_PCT = 20;

/** What an owner chooses for Autopilot. Amounts in the ad account's currency (micros). */
export const autopilotSettingsSchema = z.object({
  enabled: z.boolean(),
  /** Budget cuts AdNest's rules or the AI propose may be applied automatically. */
  allow_budget_decrease: z.boolean(),
  /** Budget raises may be applied automatically (needs a daily spend ceiling). */
  allow_budget_increase: z.boolean(),
  max_increase_pct: z.number().int().min(1).max(AUTOPILOT_MAX_CHANGE_PCT),
  max_decrease_pct: z.number().int().min(1).max(AUTOPILOT_MAX_CHANGE_PCT),
  /** The switched-on campaigns' daily budgets together may not pass this after a raise. */
  max_daily_spend_micros: z.number().int().positive().max(100_000_000_000).nullable(),
  updated_by: uuidSchema.nullable(),
  updated_at: timestampSchema.nullable(),
});
export type AutopilotSettings = z.infer<typeof autopilotSettingsSchema>;

/**
 * What an owner lets Autopilot write on its own and put in the approval list. Autopilot never
 * approves any of it: an ad or a campaign it wrote waits for an owner like any other.
 */
export const autopilotWritingSchema = z.object({
  /** New ad ideas for a running campaign, one whose click rate fell first. */
  write_ad_ideas: z.boolean(),
  /** A campaign plan for something no campaign advertises, best sellers first. */
  write_campaign_plans: z.boolean(),
  /** A second ad for a campaign AdNest created, once it has run for a while. */
  write_followup_ads: z.boolean(),
  /** Ad-idea batches Autopilot may write in seven days. */
  max_idea_batches_per_week: z.number().int().min(1).max(14),
  /** Campaign plans Autopilot may write in seven days. */
  max_plans_per_week: z.number().int().min(1).max(7),
});
export type AutopilotWriting = z.infer<typeof autopilotWritingSchema>;

/**
 * Campaigns that waste money. Removing a campaign in Google Ads is permanent, so an owner
 * approves every removal (Autopilot never does), and both switches start on the careful side. What counts as wasting money is fixed in the
 * API's code (apps/api/src/rules/wastefulCampaigns.ts), never chosen by a model.
 */
export const autopilotRemovalSchema = z.object({
  /** AdNest may propose removing a campaign that meets its rule; an owner always decides. */
  remove_wasteful_campaigns: z.boolean(),
  /**
   * AdNest AI and Autopilot may only pick campaigns AdNest created. Off: any campaign in the
   * account. An owner's own Delete button is not affected.
   */
  only_adnest_campaigns: z.boolean(),
});
export type AutopilotRemoval = z.infer<typeof autopilotRemovalSchema>;

export const DEFAULT_AUTOPILOT_REMOVAL: AutopilotRemoval = {
  remove_wasteful_campaigns: false,
  only_adnest_campaigns: true,
};

/** PUT /org/autopilot. Owners only; turning Autopilot on needs a plan that includes it. */
export const updateAutopilotSchema = autopilotSettingsSchema
  .omit({ updated_by: true, updated_at: true })
  // Left out: the writing settings stay as they are.
  .extend({
    writing: autopilotWritingSchema.strict().optional(),
    // Left out: the removal settings stay as they are.
    removal: autopilotRemovalSchema.strict().optional(),
  })
  .strict()
  .refine((s) => !s.allow_budget_increase || s.max_daily_spend_micros !== null, {
    message: 'Automatic budget raises need a maximum daily spend',
    path: ['max_daily_spend_micros'],
  });
export type UpdateAutopilotInput = z.infer<typeof updateAutopilotSchema>;

/** GET /org/autopilot. Any member. */
export const autopilotStatusSchema = z.object({
  settings: autopilotSettingsSchema,
  /** The plan includes Autopilot now. */
  available: z.boolean(),
  /** Autopilot is on and the plan includes it: it acts after the next proposals. */
  active: z.boolean(),
  /** The ad account's currency for the amounts (null without Google Ads campaigns). */
  currency: z.string().nullable(),
  /** What Autopilot may write on its own for the owner's approval. */
  writing: autopilotWritingSchema.default({
    write_ad_ideas: false,
    write_campaign_plans: false,
    write_followup_ads: false,
    max_idea_batches_per_week: 2,
    max_plans_per_week: 1,
  }),
  /** Whether AdNest may propose removing wasteful campaigns, and which ones may be picked. */
  removal: autopilotRemovalSchema.default(DEFAULT_AUTOPILOT_REMOVAL),
  /** The rule a campaign must meet to be deleted for wasting money, as numbers to show. */
  removal_rule: z
    .object({ days: z.number().int(), min_clicks: z.number().int() })
    .default({ days: 30, min_clicks: 100 }),
  /** Kinds of change Autopilot may make when allowed; everything else needs an owner. */
  automatic_actions: z.array(z.string()),
  /** Always decided by a person, whatever the settings. */
  always_need_approval: z.array(z.string()),
});
export type AutopilotStatus = z.infer<typeof autopilotStatusSchema>;

/** What Autopilot checked when it applied a change itself, kept with the request. */
export const autopilotBudgetRecordSchema = z.object({
  direction: z.enum(['increase', 'decrease']),
  change_pct: z.number(),
  limit_pct: z.number().int(),
  max_daily_spend_micros: z.number().int().nullable(),
  daily_spend_after_micros: z.number().int().nullable(),
});
export type AutopilotBudgetRecord = z.infer<typeof autopilotBudgetRecordSchema>;

/**
 * A campaign Autopilot deleted, before removals always needed an owner (2026-12-15). Kept only
 * to read those older rows; Autopilot no longer writes it.
 */
export const autopilotRemovalRecordSchema = z.object({
  action: z.literal('remove'),
  days: z.number().int(),
  clicks: z.number().int(),
  cost_micros: z.number().int(),
  conversions: z.number(),
  only_adnest_campaigns: z.boolean(),
});
export type AutopilotRemovalRecord = z.infer<typeof autopilotRemovalRecordSchema>;

export const autopilotRecordSchema = z.union([
  autopilotRemovalRecordSchema,
  autopilotBudgetRecordSchema,
]);
export type AutopilotRecord = z.infer<typeof autopilotRecordSchema>;

/** GET /api/v1/plans: the plan catalog for the pricing page, from the API's plan module. */
export const planCatalogSchema = z.object({
  plans: z.array(
    z.object({
      id: planIdSchema,
      name: z.string(),
      tagline: z.string(),
      /** A display price ("$29 a month", "Custom"). */
      price_label: z.string(),
      highlight: z.boolean(),
      mode: operatingModeSchema,
      capabilities: z.array(capabilitySchema),
      limits: z.record(limitKeySchema, z.number().int().nonnegative().nullable()),
    }),
  ),
  ad_spend_limit_currency: z.string(),
});
export type PlanCatalog = z.infer<typeof planCatalogSchema>;
