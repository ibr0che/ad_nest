import { useState, type ReactNode } from 'react';
import type { BillingOverview } from '@adnest/shared';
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
import { useAdminBilling } from '@/hooks/queries';
import { formatDateTime } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';

const PERIODS = [7, 30, 90] as const;
const number = new Intl.NumberFormat();
const usd = (micros: number | null) => (micros === null ? 'Unknown' : formatMoney(micros, 'USD'));

const FEATURE_LABELS: Record<string, string> = {
  ai_question: 'AI questions',
  ai_analysis: 'AI reviews (suggestions)',
  campaign_plan_generation: 'Campaign plans',
  creative_generation: 'Ad idea batches',
  landing_page_generation: 'Landing pages',
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function SimpleTable({
  head,
  rows,
  empty,
}: {
  head: string[];
  rows: ReactNode[][];
  empty: string;
}) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            {head.map((h, i) => (
              <TableHead key={h} className={i > 0 ? 'text-right' : undefined}>
                {h}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, r) => (
            <TableRow key={r}>
              {row.map((cell, i) => (
                <TableCell key={i} className={i > 0 ? 'text-right tabular-nums' : undefined}>
                  {cell}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function Overview({ data }: { data: BillingOverview }) {
  const ai = data.ai_cost;
  return (
    <div className="grid gap-4">
      <Section title="Subscriptions">
        <SimpleTable
          head={['Plan', 'Status', 'Organizations']}
          rows={data.subscriptions.map((s) => [
            s.plan === 'default' ? 'No subscription (default plan)' : s.plan,
            s.status,
            number.format(s.count),
          ])}
          empty="No organizations yet."
        />
      </Section>

      <Section title="Plan changes">
        <p className="mb-3 text-sm">
          {data.plan_changes.upgrades} upgrades · {data.plan_changes.downgrades} downgrades ·{' '}
          {data.plan_changes.new} new · {data.plan_changes.status_changes} status changes
        </p>
        <SimpleTable
          head={['When', 'From', 'To', 'Source']}
          rows={data.plan_changes.recent.map((c) => [
            formatDateTime(c.created_at),
            c.from_plan ? `${c.from_plan} (${c.from_status})` : '—',
            `${c.to_plan} (${c.to_status})`,
            c.source,
          ])}
          empty="No plan changes in this period."
        />
      </Section>

      <Section title="Usage by feature">
        <SimpleTable
          head={['Feature', 'Counted', 'Not counted (failed or refused)']}
          rows={data.usage_by_feature.map((u) => [
            FEATURE_LABELS[u.feature] ?? u.feature,
            number.format(u.counted),
            number.format(u.released),
          ])}
          empty="No usage."
        />
      </Section>

      <Section title="AI cost (estimate)">
        <p className="mb-3 text-sm">
          Estimated {usd(ai.estimated_cost_micros)}
          {ai.runs_without_price > 0
            ? ` · ${number.format(ai.runs_without_price)} runs have no price set (AI_PRICES)`
            : ''}
        </p>
        <SimpleTable
          head={['Model', 'Runs', 'Failed', 'Tokens in / out', 'Avg. time', 'Cost']}
          rows={ai.by_model.map((m) => [
            m.provider ? `${m.model} (${m.provider})` : m.model,
            number.format(m.runs),
            number.format(m.failed),
            `${number.format(m.input_tokens)} / ${number.format(m.output_tokens)}`,
            m.avg_duration_ms === null ? '—' : `${number.format(m.avg_duration_ms)} ms`,
            usd(m.estimated_cost_micros),
          ])}
          empty="No AI runs in this period."
        />
        {ai.by_failure.length > 0 ? (
          <div className="mt-4">
            <SimpleTable
              head={['Failure', 'Runs']}
              rows={ai.by_failure.map((f) => [f.failure, number.format(f.runs)])}
              empty=""
            />
          </div>
        ) : null}
      </Section>

      <Section title="Most AI use by organization">
        <SimpleTable
          head={['Organization', 'Runs', 'Cost']}
          rows={data.top_organizations.map((o) => [
            <span key="id" className="font-mono text-xs">
              {o.organization_id}
            </span>,
            number.format(o.runs),
            usd(o.estimated_cost_micros),
          ])}
          empty="No AI runs in this period."
        />
      </Section>

      <Section title="Limits">
        <SimpleTable
          head={['Event', 'Limit', 'Count']}
          rows={data.limit_events.map((e) => [
            e.kind === 'ad_spend_over_plan' ? 'Ad spend over plan' : 'Refused over a limit',
            e.limit_key,
            number.format(e.count),
          ])}
          empty="No limit events in this period."
        />
      </Section>

      <Section title="Stripe webhooks">
        <p className="mb-3 text-sm">
          {number.format(data.webhooks.received)} received · {number.format(data.webhooks.ignored)}{' '}
          ignored ·{' '}
          <span className={cn(data.webhooks.failed > 0 && 'text-destructive')}>
            {number.format(data.webhooks.failed)} failed
          </span>
        </p>
        <SimpleTable
          head={['Event', 'Type', 'Attempts', 'Last tried']}
          rows={data.webhooks.recent_failures.map((f) => [
            <span key="id" className="font-mono text-xs" title={f.error ?? undefined}>
              {f.id}
            </span>,
            f.type,
            number.format(f.attempts),
            formatDateTime(f.updated_at),
          ])}
          empty="No failed webhooks in this period."
        />
      </Section>
    </div>
  );
}

/** Admin: subscriptions, plan changes, usage, AI cost, limits and webhook health. */
export function BillingPage() {
  const [days, setDays] = useState<(typeof PERIODS)[number]>(30);
  const billing = useAdminBilling(days);
  return (
    <>
      <PageHeader title="Billing and usage" />
      <div className="mb-6 inline-flex rounded-full border p-1" role="group" aria-label="Period">
        {PERIODS.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={days === value}
            onClick={() => setDays(value)}
            className={cn(
              'rounded-full px-3 py-1 text-sm font-medium',
              days === value ? 'bg-primary text-primary-foreground' : 'hover:bg-foreground/5',
            )}
          >
            {value} days
          </button>
        ))}
      </div>
      <DataState query={billing} loadingRows={4}>
        {(data) => <Overview data={data} />}
      </DataState>
    </>
  );
}
