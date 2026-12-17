import { useState } from 'react';
import type { AiUsage, ProposalOutcomes } from '@adnest/shared';
import { ActivityIcon, CoinsIcon, TimerIcon, TriangleAlertIcon } from '@/components/icons';
import { Metric } from '@/components/Metric';
import { PageHeader } from '@/components/PageHeader';
import { DataState } from '@/components/states';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAdminAiUsage, ADMIN_DEFAULT_DAYS } from '@/hooks/queries';
import { cn } from '@/lib/utils';

const PERIODS = [7, 30, 90] as const;
const number = new Intl.NumberFormat();

/** 850 ms, 12.4 s. */
const seconds = (ms: number | null) =>
  ms === null ? '—' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
const percent = (value: number | null) => (value === null ? '—' : `${value}%`);

/** What each recorded failure means, in plain words. */
const FAILURE_LABELS: Record<string, string> = {
  not_authorized: 'The provider refused the API key',
  rate_limited: 'The provider’s rate limit',
  refused: 'The model refused to answer',
  cut_off: 'The answer was cut off',
  invalid_output: 'The answer was not in the required shape',
  unavailable: 'The model could not be reached',
  out_of_credit: 'The provider account is out of credit',
  no_eligible_provider: 'No provider met the privacy settings',
};

/**
 * Every organization's use of the AI: how often it ran and failed, how many tokens it used,
 * how long it took, and how often owners approved what it (and AdNest's rules) proposed.
 */
export function AiUsagePage() {
  const [days, setDays] = useState<(typeof PERIODS)[number]>(ADMIN_DEFAULT_DAYS);
  const usage = useAdminAiUsage(days);

  return (
    <>
      <PageHeader title="AI usage" />
      <div
        className="mb-6 inline-flex rounded-lg bg-secondary p-1"
        role="group"
        aria-label="Period"
      >
        {PERIODS.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={days === value}
            onClick={() => setDays(value)}
            className={cn(
              'press rounded-md px-3 py-1 text-sm font-semibold',
              days === value ? 'bg-card text-brand' : 'text-foreground/75 hover:text-foreground',
            )}
          >
            {value} days
          </button>
        ))}
      </div>
      <DataState query={usage} loadingRows={4}>
        {(data) => <Usage data={data} />}
      </DataState>
    </>
  );
}

function Usage({ data }: { data: AiUsage }) {
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          title="AI runs"
          icon={<ActivityIcon className="size-4" />}
          value={data.runs.total}
          caption={`${data.period.from} to ${data.period.to}`}
        />
        <Metric
          title="Failed"
          icon={
            <TriangleAlertIcon
              className={data.runs.failed > 0 ? 'warning-icon size-4' : 'size-4'}
            />
          }
          value={data.runs.failed}
          caption={`${percent(data.runs.failure_rate_pct)} of runs`}
        />
        <Metric
          title="Typical response time"
          icon={<TimerIcon className="size-4" />}
          value={data.duration_ms.median ?? 0}
          display={seconds(data.duration_ms.median)}
          caption={
            data.timed_runs > 0
              ? `95% within ${seconds(data.duration_ms.p95)} · slowest ${seconds(data.duration_ms.max)}`
              : 'No timed runs yet'
          }
        />
        <Metric
          title="Tokens"
          icon={<CoinsIcon className="size-4" />}
          value={data.tokens.input + data.tokens.output}
          caption={`${number.format(data.tokens.input)} in · ${number.format(data.tokens.output)} out`}
        />
      </div>

      <Card className="p-5">
        <CardHeader className="px-0 pt-0">
          <CardTitle>What owners did with the proposals</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 px-0">
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Proposed by</TableHead>
                  <TableHead className="text-right">Queued</TableHead>
                  <TableHead className="text-right">Approved</TableHead>
                  <TableHead className="text-right">Rejected</TableHead>
                  <TableHead className="text-right">Waiting</TableHead>
                  <TableHead className="text-right">Approval rate</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <OutcomeRow label="AdNest AI" outcomes={data.proposals.ai} />
                <OutcomeRow label="AdNest rules" outcomes={data.proposals.rule} />
              </TableBody>
            </Table>
          </div>
          <p className="text-sm text-muted-foreground">
            {number.format(data.proposals_refused_by_policy)} AI suggestion
            {data.proposals_refused_by_policy === 1 ? ' was' : 's were'} refused by AdNest’s checks
            before reaching an owner. The approval rate counts decided proposals only.
          </p>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <CardHeader className="px-0 pt-0">
            <CardTitle>By model</CardTitle>
          </CardHeader>
          <CardContent className="px-0">
            {data.by_model.length === 0 ? (
              <p className="text-sm text-muted-foreground">No runs in this period.</p>
            ) : (
              <div className="overflow-hidden rounded-xl border bg-card">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Model</TableHead>
                      <TableHead className="text-right">Runs</TableHead>
                      <TableHead className="text-right">Failed</TableHead>
                      <TableHead className="text-right">Tokens</TableHead>
                      <TableHead className="text-right">Typical time</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.by_model.map((row) => (
                      <TableRow key={row.model}>
                        <TableCell className="font-medium">{row.model}</TableCell>
                        <TableCell className="text-right tabular-nums">{row.runs}</TableCell>
                        <TableCell className="text-right tabular-nums">{row.failed}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {number.format(row.input_tokens + row.output_tokens)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {seconds(row.median_ms)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="p-5">
          <CardHeader className="px-0 pt-0">
            <CardTitle>Why runs failed</CardTitle>
          </CardHeader>
          <CardContent className="px-0">
            {data.failures.length === 0 ? (
              <p className="text-sm text-muted-foreground">No failures in this period.</p>
            ) : (
              <ul className="divide-y">
                {data.failures.map((failure) => (
                  <li key={failure.reason} className="flex justify-between gap-3 py-2 text-sm">
                    <span>{FAILURE_LABELS[failure.reason] ?? failure.reason}</span>
                    <span className="tabular-nums">{failure.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="p-5">
        <CardHeader className="px-0 pt-0">
          <CardTitle>Organizations using the most</CardTitle>
        </CardHeader>
        <CardContent className="px-0">
          {data.by_organization.length === 0 ? (
            <p className="text-sm text-muted-foreground">No runs in this period.</p>
          ) : (
            <div className="overflow-hidden rounded-xl border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Organization</TableHead>
                    <TableHead className="text-right">Runs</TableHead>
                    <TableHead className="text-right">Failed</TableHead>
                    <TableHead className="text-right">Tokens</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.by_organization.map((row) => (
                    <TableRow key={row.organization_id}>
                      <TableCell className="font-medium">
                        {row.name ?? row.organization_id}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{row.runs}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.failed}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {number.format(row.tokens)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function OutcomeRow({ label, outcomes }: { label: string; outcomes: ProposalOutcomes }) {
  return (
    <TableRow>
      <TableCell className="font-medium">{label}</TableCell>
      <TableCell className="text-right tabular-nums">{outcomes.created}</TableCell>
      <TableCell className="text-right tabular-nums">{outcomes.approved}</TableCell>
      <TableCell className="text-right tabular-nums">{outcomes.rejected}</TableCell>
      <TableCell className="text-right tabular-nums">{outcomes.waiting}</TableCell>
      <TableCell className="text-right tabular-nums">
        {percent(outcomes.approval_rate_pct)}
      </TableCell>
    </TableRow>
  );
}
