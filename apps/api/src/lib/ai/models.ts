/**
 * Which model answers which kind of work. Deterministic: code picks the role from the task,
 * never a model. The model ids come from the environment (`lib/ai/index.ts` builds them
 * once), so changing a model is a settings change and a restart, never a code edit.
 *
 * - ROUTINE_ANALYSIS: most work (ordinary questions, campaign reviews, ad text).
 * - COMPLEX_ANALYSIS: strategy, account structure, campaign planning, large accounts.
 * - HIGH_RISK_REVIEW: a second look at a risky proposal another model wrote.
 *
 * Choosing a model is not falling back: a provider that fails is handled by the provider's
 * own routing (OpenRouter's fallbacks), and a failed call is never retried on another role.
 */

export const AI_TASK_TYPES = ['ROUTINE_ANALYSIS', 'COMPLEX_ANALYSIS', 'HIGH_RISK_REVIEW'] as const;
export type AiTaskType = (typeof AI_TASK_TYPES)[number];

/** The model id for each role. */
export type AiModels = { routine: string; complex: string; reviewer: string };

/** The model a task runs on. */
export function selectModel(models: AiModels, task: AiTaskType): string {
  switch (task) {
    case 'COMPLEX_ANALYSIS':
      return models.complex;
    case 'HIGH_RISK_REVIEW':
      return models.reviewer;
    case 'ROUTINE_ANALYSIS':
      return models.routine;
  }
}

/**
 * Every role filled in: a role that is not set uses the base model (the provider's usual
 * model setting, or its default), so a missing setting never stops AI features.
 */
export function resolveModels(base: string, roles: Partial<AiModels> = {}): AiModels {
  return {
    routine: roles.routine ?? base,
    complex: roles.complex ?? base,
    reviewer: roles.reviewer ?? base,
  };
}

/** The roles in words, for the start-up log. Model ids are not secret. */
export function describeModels(models: AiModels): string {
  return `routine ${models.routine}, complex ${models.complex}, reviewer ${models.reviewer}`;
}
