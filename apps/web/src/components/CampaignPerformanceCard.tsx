import { useState } from 'react';
import type {
  CampaignPerformance,
  PerformanceBucket,
  PerformanceChange,
  PerformancePeriod,
} from '@adnest/shared';
import { DataState } from '@/components/states';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useCampaignPerformance } from '@/hooks/queries';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';

const PERIOD_LABELS: Record<PerformancePeriod, string> = {
  day: 'Daily',
  week: 'Weekly',
  month: 'Monthly',
};
const PERIODS = Object.keys(PERIOD_LABELS) as PerformancePeriod[];

const RUNNING: Record<PerformancePeriod, string> = {
  day: 'Today so far',
  week: 'This week so far',
  month: 'This month so far',
};
const BEFORE: Record<PerformancePeriod, string> = {
  day: 'the day before',
  week: 'the week before',
  month: 'the month before',
};

const dayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const shortFormat = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const monthFormat = new Intl.DateTimeFormat(undefined, {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const utc = (date: string) => new Date(`${date}T00:00:00Z`);

/** "Mon 30 Nov", "23 Nov – 29 Nov", "November 2026". */
export function bucketLabel(
  bucket: Pick<PerformanceBucket, 'from' | 'to'>,
  period: PerformancePeriod,
) {
  if (period === 'day') return dayFormat.format(utc(bucket.from));
  if (period === 'week') {
    return `${shortFormat.format(utc(bucket.from))} – ${shortFormat.format(utc(bucket.to))}`;
  }
  return monthFormat.format(utc(bucket.from));
}

const count = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
const percent = (n: number | null) =>
  n === null ? '–' : `${(n * 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}%`;

/** The latest finished bucket, or the running one when nothing has finished yet. */
const defaultIndex = (buckets: PerformanceBucket[]) => {
  for (let i = buckets.length - 1; i >= 0; i -= 1) if (buckets[i]!.complete) return i;
  return buckets.length - 1;
};

/**
 * How the Google Ads campaigns did by day, week or month: a spend bar per day (or week, or
 * month), the figures of the one chosen against the one before, and each campaign's share.
 * Everything comes from AdNest's synced copy, worked out by the API.
 */
export function CampaignPerformanceCard() {
  const [period, setPeriod] = useState<PerformancePeriod>('day');
  const performance = useCampaignPerformance(period);
  return (
    <DataState query={performance} loadingRows={4}>
      {(data) =>
        data.has_google_ads ? (
          <Card className="mt-4 p-5">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 px-0 pt-0">
              <CardTitle>Campaign performance</CardTitle>
              <div
                className="inline-flex rounded-full border p-1"
                role="group"
                aria-label="Group by"
              >
                {PERIODS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={period === value}
                    onClick={() => setPeriod(value)}
                    className={cn(
                      'rounded-full px-3 py-1 text-sm font-medium',
                      period === value
                        ? 'bg-primary text-primary-foreground'
                        : 'hover:bg-foreground/5',
                    )}
                  >
                    {PERIOD_LABELS[value]}
                  </button>
                ))}
              </div>
            </CardHeader>
            <CardContent className="px-0">
              {/* Keyed by period, so the chosen bar starts again on the latest finished one. */}
              <Performance key={data.period} data={data} />
            </CardContent>
          </Card>
        ) : null
      }
    </DataState>
  );
}

function Performance({ data }: { data: CampaignPerformance }) {
  const [chosen, setChosen] = useState<number | null>(null);
  const { buckets, period } = data;
  const currency = data.currency ?? 'USD';

  if (buckets.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        No figures yet. They appear after the next Google Ads sync with any activity.
      </p>
    );
  }

  const index = Math.min(chosen ?? defaultIndex(buckets), buckets.length - 1);
  const bucket = buckets[index]!;
  const maxCost = Math.max(1, ...buckets.map((b) => b.totals.cost_micros));
  const names = new Map(data.campaigns.map((c) => [c.id, c.name]));
  const money = (micros: number | null) => (micros === null ? '–' : formatMoney(micros, currency));

  return (
    <div className="space-y-5">
      <div>
        <div className="flex h-32 items-end gap-0.5" role="group" aria-label={`Spend by ${period}`}>
          {buckets.map((b, i) => {
            const label = bucketLabel(b, period);
            const height = (b.totals.cost_micros / maxCost) * 100;
            return (
              <button
                key={b.from}
                type="button"
                aria-pressed={i === index}
                aria-label={`${label}: ${money(b.totals.cost_micros)} spent`}
                onClick={() => setChosen(i)}
                className="group relative flex h-full min-w-0 flex-1 items-end rounded-sm hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  className={cn(
                    'block w-full rounded-t-[4px]',
                    i === index ? 'bg-brand' : 'bg-brand/35 group-hover:bg-brand/60',
                    !b.complete && i !== index && 'bg-brand/20',
                  )}
                  // A sliver for a day with nothing spent, so every day can be chosen.
                  style={{ height: `${Math.max(height, 1.5)}%` }}
                />
                <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 rounded-md border bg-popover px-2 py-1 text-xs whitespace-nowrap text-popover-foreground shadow-sm group-hover:block group-focus-visible:block">
                  {label}
                  <br />
                  <span className="font-medium tabular-nums">{money(b.totals.cost_micros)}</span>
                  {b.complete ? null : ' so far'}
                </span>
              </button>
            );
          })}
        </div>
        <div className="mt-1 flex justify-between text-xs text-muted-foreground">
          <span>{bucketLabel(buckets[0]!, period)}</span>
          <span>{bucketLabel(buckets.at(-1)!, period)}</span>
        </div>
      </div>

      <div>
        <p className="mb-3 text-sm font-medium">
          {bucket.complete ? bucketLabel(bucket, period) : RUNNING[period]}
          {!bucket.complete ? (
            <span className="font-normal text-muted-foreground">
              {' '}
              (figures arrive with each sync)
            </span>
          ) : null}
        </p>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Figure
            label="Spend"
            value={money(bucket.totals.cost_micros)}
            change={bucket.change_pct}
            pick="cost"
          />
          <Figure
            label="Clicks"
            value={count(bucket.totals.clicks)}
            change={bucket.change_pct}
            pick="clicks"
          />
          <Figure
            label="Conversions"
            value={count(bucket.totals.conversions)}
            change={bucket.change_pct}
            pick="conversions"
          />
          <Figure
            label="Cost per conversion"
            value={money(bucket.totals.cost_per_conversion_micros)}
            change={bucket.change_pct}
            pick="cost_per_conversion"
          />
          <Figure label="Click rate" value={percent(bucket.totals.ctr)} />
          <Figure
            label="Return on ad spend"
            value={bucket.totals.roas === null ? '–' : `${count(bucket.totals.roas)}×`}
            change={bucket.change_pct}
            pick="roas"
          />
        </dl>
        {bucket.change_pct ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Changes are against {BEFORE[period]}.
          </p>
        ) : null}
        {!bucket.covered ? (
          <p className="mt-2 text-xs text-muted-foreground">
            AdNest&apos;s copy starts on {shortFormat.format(utc(data.data_from!))}, so this covers
            only part of it.
          </p>
        ) : null}
      </div>

      {bucket.campaigns.length === 0 ? (
        <p className="text-sm text-muted-foreground">No campaign had any activity.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Campaign</th>
                <th className="py-2 pr-3 text-right font-medium">Spend</th>
                <th className="py-2 pr-3 text-right font-medium">Clicks</th>
                <th className="py-2 pr-3 text-right font-medium">Conversions</th>
                <th className="py-2 pr-3 text-right font-medium">Cost / conv.</th>
                <th className="py-2 text-right font-medium">Click rate</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {bucket.campaigns.map((c) => (
                <tr key={c.campaign_id}>
                  <td className="max-w-56 truncate py-2 pr-3 font-medium">
                    {names.get(c.campaign_id) ?? 'Campaign'}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">{money(c.cost_micros)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{count(c.clicks)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{count(c.conversions)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {money(c.cost_per_conversion_micros)}
                  </td>
                  <td className="py-2 text-right tabular-nums">{percent(c.ctr)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.synced_at ? (
        <p className="text-xs text-muted-foreground">
          Last copied from Google Ads {new Date(data.synced_at).toLocaleString()}.
        </p>
      ) : null}
    </div>
  );
}

function Figure({
  label,
  value,
  change,
  pick,
}: {
  label: string;
  value: string;
  change?: PerformanceChange | null;
  pick?: keyof PerformanceChange;
}) {
  const pct = change && pick ? change[pick] : null;
  return (
    <div className="rounded-lg border px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold tabular-nums">{value}</dd>
      {pct !== null ? (
        <dd className="text-xs text-muted-foreground tabular-nums">
          {pct > 0 ? '+' : ''}
          {pct.toLocaleString(undefined, { maximumFractionDigits: 1 })}%
        </dd>
      ) : null}
    </div>
  );
}
