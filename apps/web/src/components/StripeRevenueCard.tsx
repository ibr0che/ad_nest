import type { StripeCurrencyRevenue, StripeRevenueResponse } from '@adnest/shared';
import { Stat } from '@/components/BusinessSummaryCard';
import { SERIES_COLORS, Sparkline } from '@/components/charts';
import { DataState, EmptyState } from '@/components/states';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useStripeRevenue } from '@/hooks/queries';
import { formatMinor } from '@/lib/money';

/** The API's days are UTC days. */
const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

/**
 * What the organization's own Stripe account took in over the last 30 days, from AdNest's
 * synced copy. Each currency stands alone, and nothing here is added to Shopify's sales.
 */
export function StripeRevenueCard() {
  const revenue = useStripeRevenue();
  return (
    <Card className="mt-4 p-5">
      <CardHeader className="px-0 pt-0">
        <CardTitle>Stripe revenue, last 30 days</CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        <DataState query={revenue} loadingRows={3}>
          {(data) => <Revenue data={data} />}
        </DataState>
      </CardContent>
    </Card>
  );
}

function Revenue({ data }: { data: StripeRevenueResponse }) {
  return (
    <div className="space-y-6">
      {data.currencies.length === 0 ? (
        <EmptyState
          title="No payments to show"
          description={
            data.last_synced_at
              ? 'Your Stripe account had no payments in the last 30 days.'
              : 'An owner can bring them in with Sync Stripe data, in Settings under Connections.'
          }
        />
      ) : (
        data.currencies.map((figures) => (
          <section key={figures.currency}>
            {data.currencies.length > 1 ? (
              <h3 className="mb-3 text-sm font-semibold">Paid in {figures.currency}</h3>
            ) : null}
            <CurrencyFigures figures={figures} />
          </section>
        ))
      )}
      <p className="text-sm">
        Active subscriptions:{' '}
        <span className="font-semibold tabular-nums">{data.active_subscriptions}</span>
      </p>
      <p className="text-xs text-muted-foreground">
        Kept apart from Shopify sales: an order paid through Stripe can be in both.
      </p>
    </div>
  );
}

function CurrencyFigures({ figures }: { figures: StripeCurrencyRevenue }) {
  const money = (minor: number) => formatMinor(minor, figures.currency);
  const active = figures.days.filter((d) => d.gross_minor !== 0 || d.net_minor !== 0);
  return (
    <div className="space-y-4">
      <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Gross revenue" value={money(figures.gross_minor)} />
        <Stat label="Refunds" value={money(figures.refunds_minor)} />
        {figures.disputes_minor !== 0 ? (
          <Stat label="Disputes" value={money(figures.disputes_minor)} />
        ) : null}
        <Stat label="Stripe fees" value={money(figures.fees_minor)} />
        <Stat
          label="Net revenue"
          value={money(figures.net_minor)}
          tone={figures.net_minor < 0 ? 'negative' : undefined}
        />
        <Stat label="Transactions" value={figures.transactions.toLocaleString()} />
        <Stat
          label="Average order value"
          value={figures.average_order_minor === null ? 'None' : money(figures.average_order_minor)}
        />
        <Stat label="Subscription revenue" value={money(figures.subscription_minor)} />
        {figures.revenue_per_ad_spend !== null ? (
          <Stat
            label="Revenue per 1 spent on Google Ads"
            value={figures.revenue_per_ad_spend.toLocaleString(undefined, {
              maximumFractionDigits: 2,
            })}
          >
            all Stripe revenue divided by Google Ads spend, not sales Google tracked
          </Stat>
        ) : null}
      </dl>
      <div className="space-y-2">
        <h4 className="text-sm font-semibold">Revenue by day</h4>
        <Sparkline values={figures.days.map((d) => d.gross_minor)} color={SERIES_COLORS[2]} />
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">Show the figures by date</summary>
          <Table aria-label={`Revenue by day in ${figures.currency}`} className="mt-2">
            <TableHeader>
              <TableRow>
                <TableHead>Day</TableHead>
                <TableHead className="text-right">Gross</TableHead>
                <TableHead className="text-right">Net</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {active.map((d) => (
                <TableRow key={d.date}>
                  <TableCell>{day.format(new Date(d.date))}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(d.gross_minor)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(d.net_minor)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </details>
      </div>
    </div>
  );
}
