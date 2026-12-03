import { lazy, Suspense } from 'react';
import type { CampaignPerformance } from '@adnest/shared';
import { bucketLabel, SAMPLE_NOTE, tickLabel } from '@/components/CampaignPerformanceCard';
import type { GraphRow } from '@/components/PerformanceGraphs';
import { DataState } from '@/components/states';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useCampaignPerformance } from '@/hooks/queries';
import { formatMoney, formatMoneyCompact } from '@/lib/money';

// The chart library arrives after the page is on screen (see PerformanceGraphs.tsx).
const HistoryGraph = lazy(() =>
  import('@/components/PerformanceGraphs').then((m) => ({ default: m.HistoryGraph })),
);

/**
 * What the Google Ads campaigns spent in each of the last six months, this month so far
 * last: the history behind the "Spend this month" tile. From the daily figures AdNest
 * copies at each sync (the API adds them up by month), so it starts where that copy starts.
 * Nothing is shown without Google Ads.
 */
export function SpendHistoryCard() {
  const performance = useCampaignPerformance('month');
  return (
    <DataState query={performance} loadingRows={3}>
      {(data) =>
        data.has_google_ads || data.includes_samples ? (
          <Card className="mt-4 p-5">
            <CardHeader className="px-0 pt-0">
              <CardTitle>Spend history</CardTitle>
            </CardHeader>
            <CardContent className="px-0">
              <History data={data} />
            </CardContent>
          </Card>
        ) : null
      }
    </DataState>
  );
}

function History({ data }: { data: CampaignPerformance }) {
  const { buckets } = data;
  const currency = data.currency ?? 'USD';
  if (buckets.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        No history yet. It builds up from the first Google Ads sync with any spend.
      </p>
    );
  }

  const rows = buckets.map((b): GraphRow => ({
    key: b.from,
    label: bucketLabel(b, 'month'),
    tick: tickLabel(b, 'month'),
    complete: b.complete,
    spend: b.totals.cost_micros,
  }));
  const now = buckets.at(-1)!;
  const before = buckets.at(-2);
  const partial = buckets.find((b) => !b.covered);

  return (
    <div className="space-y-3">
      <dl className="flex flex-wrap gap-x-8 gap-y-2">
        <div>
          <dt className="text-xs text-muted-foreground">
            {now.complete ? bucketLabel(now, 'month') : 'This month so far'}
          </dt>
          <dd className="text-2xl font-semibold tracking-tight">
            {formatMoney(now.totals.cost_micros, currency)}
          </dd>
        </div>
        {before ? (
          <div>
            <dt className="text-xs text-muted-foreground">{bucketLabel(before, 'month')}</dt>
            <dd className="text-2xl font-semibold tracking-tight text-muted-foreground">
              {formatMoney(before.totals.cost_micros, currency)}
            </dd>
          </div>
        ) : null}
      </dl>
      <Suspense fallback={<Skeleton className="h-56 w-full" />}>
        <HistoryGraph
          rows={rows}
          dataKey="spend"
          name="Spend"
          format={(n) => formatMoney(Math.round(n), currency)}
          formatAxis={(n) => formatMoneyCompact(n, currency)}
          label="Spend by month"
        />
      </Suspense>
      {partial ? (
        <p className="text-xs text-muted-foreground">
          AdNest&apos;s copy does not cover all of {bucketLabel(partial, 'month')}, so that month
          shows only part of its spend.
        </p>
      ) : null}
      {data.includes_samples ? (
        <p className="text-xs text-muted-foreground">{SAMPLE_NOTE}</p>
      ) : null}
    </div>
  );
}
