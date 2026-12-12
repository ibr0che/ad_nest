import { lazy, Suspense, useState } from 'react';
import type {
  CampaignPerformance,
  PerformanceBucket,
  PerformanceChange,
  PerformanceFigures,
  PerformancePeriod,
} from '@adnest/shared';
import {
  ChartLegend,
  OTHER_COLOR,
  SegmentedBar,
  SERIES_COLORS,
  Sparkline,
} from '@/components/charts';
import { ArrowLeftIcon, ArrowRightIcon } from '@/components/icons';
import type { GraphRow } from '@/components/PerformanceGraphs';
import { DataState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useCampaignPerformance } from '@/hooks/queries';
import { formatMoney, formatMoneyCompact } from '@/lib/money';
import { cn } from '@/lib/utils';

// The chart library arrives after the page is on screen (see PerformanceGraphs.tsx).
const StackedGraph = lazy(() =>
  import('@/components/PerformanceGraphs').then((m) => ({ default: m.StackedGraph })),
);

/** What the columns can show. Each adds up across campaigns, so the columns can be stacked. */
const METRICS = {
  spend: { label: 'Spend', money: true, pick: (f: PerformanceFigures) => f.cost_micros },
  clicks: { label: 'Clicks', money: false, pick: (f: PerformanceFigures) => f.clicks },
  conversions: {
    label: 'Conversions',
    money: false,
    pick: (f: PerformanceFigures) => f.conversions,
  },
} as const;
type Metric = keyof typeof METRICS;
const METRIC_KEYS = Object.keys(METRICS) as Metric[];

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

/** Said wherever figures include the sample campaigns' made-up days. */
export const SAMPLE_NOTE =
  'Includes made-up figures for the sample campaigns, so you can see how this looks.';

const monthTickFormat = new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' });
/** Under the graph's axis: "30 Nov" for a day or a week (its first day), "Nov" for a month. */
export function tickLabel(bucket: Pick<PerformanceBucket, 'from'>, period: PerformancePeriod) {
  return (period === 'month' ? monthTickFormat : shortFormat).format(utc(bucket.from));
}

/** The two kinds of campaign the conversions are split between, as the page names them. */
export const ORIGIN_LABELS = {
  adnest: 'Campaigns AdNest created',
  other: 'Your other campaigns',
} as const;

/**
 * The conversions in `buckets` split by who made the campaign: AdNest (from one of its
 * campaign plans) or anyone else (made in Google Ads itself, or elsewhere). Null when AdNest
 * created none of the campaigns, so there is nothing to tell apart.
 */
export function conversionsByOrigin(
  campaigns: CampaignPerformance['campaigns'],
  buckets: PerformanceBucket[],
): { adnest: number; other: number } | null {
  const ours = new Set(campaigns.filter((c) => c.created_by_adnest).map((c) => c.id));
  if (ours.size === 0) return null;
  const split = { adnest: 0, other: 0 };
  for (const bucket of buckets) {
    for (const c of bucket.campaigns) {
      split[ours.has(c.campaign_id) ? 'adnest' : 'other'] += c.conversions;
    }
  }
  return split;
}

/** The split as the parts of a bar and its key. */
export function originParts(split: { adnest: number; other: number }) {
  return [
    { name: ORIGIN_LABELS.adnest, value: split.adnest, color: SERIES_COLORS[0] },
    { name: ORIGIN_LABELS.other, value: split.other, color: OTHER_COLOR },
  ].map((part) => ({ ...part, display: count(part.value) }));
}

const count = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
const compactCount = (n: number) =>
  n.toLocaleString(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const percent = (n: number | null) =>
  n === null ? '–' : `${(n * 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}%`;

/** The latest finished bucket, or the running one when nothing has finished yet. */
const defaultIndex = (buckets: PerformanceBucket[]) => {
  for (let i = buckets.length - 1; i >= 0; i -= 1) if (buckets[i]!.complete) return i;
  return buckets.length - 1;
};

/**
 * How the Google Ads campaigns did by day, week or month: a spend column per day (or week,
 * or month) coloured by campaign, the figures of the one chosen against the one before (each
 * with its trend over everything shown), and each campaign's share.
 * Everything comes from AdNest's synced copy, worked out by the API.
 */
export function CampaignPerformanceCard() {
  const [period, setPeriod] = useState<PerformancePeriod>('day');
  const [metric, setMetric] = useState<Metric>('spend');
  const performance = useCampaignPerformance(period);
  return (
    <DataState query={performance} loadingRows={4}>
      {(data) =>
        data.has_google_ads || data.includes_samples ? (
          <Card className="mt-4 p-5">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 px-0 pt-0">
              <CardTitle>Campaign performance</CardTitle>
              <div className="flex flex-wrap items-center gap-2">
                <Pills
                  label="Show"
                  options={METRIC_KEYS.map((key) => [key, METRICS[key].label])}
                  value={metric}
                  onChange={setMetric}
                />
                <Pills
                  label="Group by"
                  options={PERIODS.map((key) => [key, PERIOD_LABELS[key]])}
                  value={period}
                  onChange={setPeriod}
                />
              </div>
            </CardHeader>
            <CardContent className="px-0">
              {/* Keyed by period, so the chosen bar starts again on the latest finished one. */}
              <Performance key={data.period} data={data} metric={metric} />
            </CardContent>
          </Card>
        ) : null
      }
    </DataState>
  );
}

/** A row of choices where one is on: what the graph shows, how it is grouped. */
function Pills<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: [T, string][];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="inline-flex rounded-lg bg-secondary p-1" role="group" aria-label={label}>
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={cn(
            'rounded-md px-3 py-1 text-sm font-semibold transition-colors',
            value === key ? 'bg-card text-brand' : 'text-foreground/75 hover:text-foreground',
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function Performance({ data, metric }: { data: CampaignPerformance; metric: Metric }) {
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
  const names = new Map(data.campaigns.map((c) => [c.id, c.name]));
  const ours = new Set(data.campaigns.filter((c) => c.created_by_adnest).map((c) => c.id));
  const origin = conversionsByOrigin(data.campaigns, [bucket]);
  const money = (micros: number | null) => (micros === null ? '–' : formatMoney(micros, currency));
  const { pick, money: inMoney } = METRICS[metric];
  const series = campaignSeries(data, pick);
  const show = inMoney ? (n: number) => formatMoney(Math.round(n), currency) : count;
  const axis = inMoney ? (n: number) => formatMoneyCompact(n, currency) : compactCount;
  const rows = buckets.map((b): GraphRow => {
    const row: GraphRow = {
      key: b.from,
      label: bucketLabel(b, period),
      tick: tickLabel(b, period),
      complete: b.complete,
    };
    for (const s of series) row[s.key] = s.value(b);
    return row;
  });
  const trend = (pick: (figures: PerformanceBucket['totals']) => number | null) =>
    buckets.map((b) => pick(b.totals));

  return (
    <div className="space-y-5">
      <div>
        <Suspense fallback={<Skeleton className="h-56 w-full" />}>
          <StackedGraph
            rows={rows}
            series={series}
            chosen={index}
            onChoose={setChosen}
            format={show}
            formatAxis={axis}
            label={`${METRICS[metric].label} by ${period}`}
          />
        </Suspense>
        {series.length > 1 ? (
          <ChartLegend
            className="mt-3"
            items={series.map((s) => ({ name: s.name, color: s.color }))}
          />
        ) : null}
      </div>

      <div>
        <div className="mb-3 flex items-center gap-2">
          {/* The same choice as pressing a column, for the keyboard and for touch. */}
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={`Earlier ${period}`}
            disabled={index === 0}
            onClick={() => setChosen(index - 1)}
          >
            <ArrowLeftIcon className="size-3.5" aria-hidden />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={`Later ${period}`}
            disabled={index === buckets.length - 1}
            onClick={() => setChosen(index + 1)}
          >
            <ArrowRightIcon className="size-3.5" aria-hidden />
          </Button>
          <p className="text-sm font-medium" aria-live="polite">
            {bucket.complete ? bucketLabel(bucket, period) : RUNNING[period]}
            {!bucket.complete ? (
              <span className="font-normal text-muted-foreground">
                {' '}
                (figures arrive with each sync)
              </span>
            ) : null}
          </p>
        </div>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Figure
            label="Spend"
            value={money(bucket.totals.cost_micros)}
            change={bucket.change_pct}
            pick="cost"
            trend={trend((t) => t.cost_micros)}
            at={index}
          />
          <Figure
            label="Clicks"
            value={count(bucket.totals.clicks)}
            change={bucket.change_pct}
            pick="clicks"
            trend={trend((t) => t.clicks)}
            at={index}
          />
          <Figure
            label="Conversions"
            value={count(bucket.totals.conversions)}
            change={bucket.change_pct}
            pick="conversions"
            trend={trend((t) => t.conversions)}
            at={index}
          />
          <Figure
            label="Cost per conversion"
            value={money(bucket.totals.cost_per_conversion_micros)}
            change={bucket.change_pct}
            pick="cost_per_conversion"
            trend={trend((t) => t.cost_per_conversion_micros)}
            at={index}
          />
          <Figure
            label="Click rate"
            value={percent(bucket.totals.ctr)}
            trend={trend((t) => t.ctr)}
            at={index}
          />
          <Figure
            label="Return on ad spend"
            value={bucket.totals.roas === null ? '–' : `${count(bucket.totals.roas)}×`}
            change={bucket.change_pct}
            pick="roas"
            trend={trend((t) => t.roas)}
            at={index}
          />
        </dl>
        {bucket.change_pct ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Changes are against {BEFORE[period]}.
          </p>
        ) : null}
        {origin ? (
          <div className="mt-4 space-y-2">
            <p className="text-xs text-muted-foreground">Conversions by who made the campaign</p>
            <SegmentedBar
              label="Conversions by who made the campaign"
              parts={originParts(origin)}
            />
            <ChartLegend items={originParts(origin)} />
          </div>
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
                  <td className="max-w-56 py-2 pr-3 font-medium">
                    <span className="flex items-center gap-2">
                      <span className="truncate">{names.get(c.campaign_id) ?? 'Campaign'}</span>
                      {ours.has(c.campaign_id) ? (
                        <Badge variant="outline" title="AdNest created this campaign">
                          AdNest
                        </Badge>
                      ) : null}
                    </span>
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
      {data.includes_samples ? (
        <p className="text-xs text-muted-foreground">{SAMPLE_NOTE}</p>
      ) : null}
    </div>
  );
}

function Figure({
  label,
  value,
  change,
  pick,
  trend,
  at,
}: {
  label: string;
  value: string;
  change?: PerformanceChange | null;
  pick?: keyof PerformanceChange;
  /** The figure in every day, week or month shown, oldest first. */
  trend: (number | null)[];
  /** Which of them is the chosen one: it gets the dot. */
  at: number;
}) {
  const pct = change && pick ? change[pick] : null;
  return (
    <div className="flex flex-col rounded-lg border px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold tabular-nums">{value}</dd>
      {/* The line keeps its place when there is no change to show. */}
      <dd className="min-h-4 text-xs text-muted-foreground tabular-nums">
        {pct !== null
          ? `${pct > 0 ? '+' : ''}${pct.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`
          : null}
      </dd>
      <dd className="mt-auto pt-2">
        <Sparkline values={trend} marker={at} />
      </dd>
    </div>
  );
}

const MAX_SERIES = SERIES_COLORS.length;

/**
 * Which campaigns get a colour of their own in the graph: the biggest spenders over
 * everything shown, biggest first (ranked by spend whatever the graph shows, so a campaign
 * keeps its colour when the figure is switched); past five campaigns, the top four and the
 * rest together as "Other campaigns". Each answers its figure in one bucket.
 */
function campaignSeries(data: CampaignPerformance, pick: (figures: PerformanceFigures) => number) {
  const totals = new Map<string, number>();
  for (const bucket of data.buckets) {
    for (const c of bucket.campaigns) {
      totals.set(c.campaign_id, (totals.get(c.campaign_id) ?? 0) + c.cost_micros);
    }
  }
  // A campaign with clicks but no spend still shows, after the spenders.
  const ranked = [...totals]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id]) => id);
  const named = ranked.length > MAX_SERIES ? ranked.slice(0, MAX_SERIES - 1) : ranked;
  const names = new Map(data.campaigns.map((c) => [c.id, c.name]));
  const valueIn = (bucket: PerformanceBucket, id: string) => {
    const figures = bucket.campaigns.find((c) => c.campaign_id === id);
    return figures ? pick(figures) : 0;
  };

  const series: {
    key: string;
    name: string;
    color: string;
    value: (bucket: PerformanceBucket) => number;
  }[] = named.map((id, n) => ({
    key: id,
    name: names.get(id) ?? 'Campaign',
    color: SERIES_COLORS[n]!,
    value: (bucket: PerformanceBucket) => valueIn(bucket, id),
  }));
  if (named.length < ranked.length) {
    series.push({
      key: 'other',
      name: 'Other campaigns',
      color: OTHER_COLOR,
      value: (bucket) =>
        Math.max(0, pick(bucket.totals) - named.reduce((sum, id) => sum + valueIn(bucket, id), 0)),
    });
  }
  return series;
}
