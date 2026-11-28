/**
 * The AI usage page's figures, worked out from the recorded AI runs and the proposals
 * queued by the AI and by AdNest's rules. Pure: no I/O.
 */
import type { AiUsage, ProposalOutcomes } from '@adnest/shared';

/** One recorded call to the model, as needed here. */
export type AiRunFacts = {
  organization_id: string;
  model: string;
  status: 'succeeded' | 'failed';
  input_tokens: number;
  output_tokens: number;
  proposals_skipped: number;
  error: string | null;
  /** Null for runs recorded before durations were. */
  duration_ms: number | null;
};

/** A proposal queued by the AI or AdNest's rules, as needed here. */
export type MachineProposalFacts = {
  source: 'ai' | 'rule';
  status: 'pending' | 'approved' | 'rejected';
};

const MAX_ORGANIZATIONS = 10;
const oneDecimal = (value: number) => Math.round(value * 10) / 10;
const pct = (part: number, whole: number) => (whole > 0 ? oneDecimal((part / whole) * 100) : null);

/** The value at quantile `q` (0..1) of sorted numbers, nearest rank; null when empty. */
function quantile(sorted: number[], q: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.max(1, Math.ceil(q * sorted.length));
  return sorted[rank - 1]!;
}

function outcomes(proposals: MachineProposalFacts[]): ProposalOutcomes {
  const approved = proposals.filter((p) => p.status === 'approved').length;
  const rejected = proposals.filter((p) => p.status === 'rejected').length;
  return {
    created: proposals.length,
    approved,
    rejected,
    waiting: proposals.length - approved - rejected,
    approval_rate_pct: pct(approved, approved + rejected),
  };
}

export function summarizeAiUsage(input: {
  runs: AiRunFacts[];
  proposals: MachineProposalFacts[];
  period: { from: string; to: string; days: number };
  organizationNames: ReadonlyMap<string, string>;
}): AiUsage {
  const { runs } = input;
  const failed = runs.filter((run) => run.status === 'failed');
  const durations = runs
    .map((run) => run.duration_ms)
    .filter((ms): ms is number => ms !== null)
    .sort((a, b) => a - b);

  const failures = new Map<string, number>();
  for (const run of failed) {
    const reason = run.error ?? 'unknown';
    failures.set(reason, (failures.get(reason) ?? 0) + 1);
  }

  const models = new Map<string, AiRunFacts[]>();
  const organizations = new Map<string, AiRunFacts[]>();
  for (const run of runs) {
    models.set(run.model, [...(models.get(run.model) ?? []), run]);
    organizations.set(run.organization_id, [
      ...(organizations.get(run.organization_id) ?? []),
      run,
    ]);
  }
  const sum = (own: AiRunFacts[], pick: (run: AiRunFacts) => number) =>
    own.reduce((total, run) => total + pick(run), 0);

  return {
    period: input.period,
    runs: {
      total: runs.length,
      succeeded: runs.length - failed.length,
      failed: failed.length,
      failure_rate_pct: pct(failed.length, runs.length),
    },
    failures: [...failures]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)),
    tokens: { input: sum(runs, (r) => r.input_tokens), output: sum(runs, (r) => r.output_tokens) },
    duration_ms: {
      median: quantile(durations, 0.5),
      p95: quantile(durations, 0.95),
      max: durations.at(-1) ?? null,
    },
    timed_runs: durations.length,
    by_model: [...models]
      .map(([model, own]) => ({
        model,
        runs: own.length,
        failed: own.filter((run) => run.status === 'failed').length,
        input_tokens: sum(own, (r) => r.input_tokens),
        output_tokens: sum(own, (r) => r.output_tokens),
        median_ms: quantile(
          own
            .map((run) => run.duration_ms)
            .filter((ms): ms is number => ms !== null)
            .sort((a, b) => a - b),
          0.5,
        ),
      }))
      .sort((a, b) => b.runs - a.runs || a.model.localeCompare(b.model)),
    proposals_refused_by_policy: sum(runs, (r) => r.proposals_skipped),
    proposals: {
      ai: outcomes(input.proposals.filter((p) => p.source === 'ai')),
      rule: outcomes(input.proposals.filter((p) => p.source === 'rule')),
    },
    by_organization: [...organizations]
      .map(([organizationId, own]) => ({
        organization_id: organizationId,
        name: input.organizationNames.get(organizationId) ?? null,
        runs: own.length,
        failed: own.filter((run) => run.status === 'failed').length,
        tokens: sum(own, (r) => r.input_tokens + r.output_tokens),
      }))
      .sort((a, b) => b.tokens - a.tokens || b.runs - a.runs)
      .slice(0, MAX_ORGANIZATIONS),
  };
}
