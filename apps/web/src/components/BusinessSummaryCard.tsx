import type { BusinessSummary } from '@adnest/shared';
import { Link } from 'react-router';
import { ChartLegend, SegmentedBar, SERIES_COLORS, type ChartPart } from '@/components/charts';
import { DataState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useBusinessSummary } from '@/hooks/queries';
import { formatMoney } from '@/lib/money';

/**
 * The store's sales next to the ad spend, over the last 30 days, in plain words. Every
 * figure is worked out by the API from AdNest's synced copies; one it cannot work out is
 * shown as unknown with the reason, never as 0.
 */
export function BusinessSummaryCard() {
  const summary = useBusinessSummary();
  return (
    <Card className="mt-4 p-5">
      <CardHeader className="px-0 pt-0">
        <CardTitle>Your business, last 30 days</CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        <DataState query={summary} loadingRows={3}>
          {(data) => (data.has_store ? <Summary data={data} /> : <NoStore />)}
        </DataState>
      </CardContent>
    </Card>
  );
}

function NoStore() {
  return (
    <p className="py-4 text-sm text-muted-foreground">
      <Link to="/settings/connections" className="font-medium text-foreground underline">
        Connect Shopify
      </Link>{' '}
      to see your sales, what your goods cost and what is running low, next to your ad spend.
    </p>
  );
}

function Summary({ data }: { data: BusinessSummary }) {
  const money = (micros: number | null, currency: string | null) =>
    micros === null || currency === null ? 'Unknown' : formatMoney(micros, currency);
  const afterAds = data.estimated_contribution_after_ads_micros;
  const contribution = afterAds ?? data.estimated_contribution_micros;
  const split = salesSplit(data);

  return (
    <div className="space-y-6">
      <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="Product sales"
          value={data.orders === 0 ? 'No sales' : money(data.product_sales_micros, data.currency)}
        >
          {data.orders} order{data.orders === 1 ? '' : 's'}, {data.units_sold} item
          {data.units_sold === 1 ? '' : 's'}
        </Stat>
        <Stat
          label="Cost of goods sold"
          value={data.orders === 0 ? 'None' : money(data.cost_of_goods_micros, data.currency)}
        >
          from the cost per item in Shopify
        </Stat>
        <Stat label="Ad spend" value={money(data.ad_spend_micros, data.ad_currency)}>
          {data.ad_spend_micros === null ? 'Google Ads not connected or not synced' : 'Google Ads'}
        </Stat>
        <Stat
          label={afterAds !== null ? 'Estimated contribution after ads' : 'Estimated contribution'}
          value={money(contribution, data.currency)}
          tone={contribution !== null && contribution < 0 ? 'negative' : undefined}
        >
          {afterAds !== null ? 'sales − cost of goods − ad spend' : 'sales − cost of goods'}
        </Stat>
      </dl>
      {split ? (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Where the sales money went</h3>
          <SegmentedBar tall label="Product sales" parts={split} />
          <ChartLegend items={split} />
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">
        An estimate, not profit: shipping, payment fees and other costs are not included.
        {data.unknown_because ? ` Some figures are unknown: ${data.unknown_because}` : ''}
      </p>

      <div className="grid gap-6 lg:grid-cols-2">
        <section>
          <h3 className="mb-2 text-sm font-semibold">Running low</h3>
          {data.stock_alerts.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing that is selling is about to run out.
            </p>
          ) : (
            <ul className="divide-y">
              {data.stock_alerts.map((alert) => (
                <li
                  key={`${alert.product_id}-${alert.sku ?? alert.variant_title}`}
                  className="flex items-center justify-between gap-3 py-2 text-sm"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{alert.product_title}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {alert.variant_title !== 'Default Title' ? `${alert.variant_title} · ` : ''}
                      {alert.units_sold} sold in 30 days
                    </span>
                  </span>
                  {alert.level === 'out' ? (
                    <Badge variant="destructive">Sold out</Badge>
                  ) : (
                    <Badge variant="secondary">
                      {alert.inventory} left
                      {alert.days_of_stock !== null
                        ? ` · about ${Math.max(1, Math.round(alert.days_of_stock))} days`
                        : ''}
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h3 className="mb-2 text-sm font-semibold">Best sellers</h3>
          {data.products.length === 0 ? (
            <p className="text-sm text-muted-foreground">No sales in the last 30 days.</p>
          ) : (
            <ul className="divide-y">
              {data.products.slice(0, 5).map((product) => (
                <li
                  key={product.product_id ?? 'removed'}
                  className="flex items-center justify-between gap-3 py-2 text-sm"
                >
                  <span className="min-w-0 truncate font-medium">{product.title}</span>
                  <span className="shrink-0 text-right tabular-nums">
                    {money(product.sales_micros, data.currency)}
                    <span className="block text-xs text-muted-foreground">
                      {product.margin_pct !== null
                        ? `${product.margin_pct}% kept after cost of goods`
                        : 'cost not entered'}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {data.product_links.length > 0 && <AdsAndProducts data={data} money={money} />}
    </div>
  );
}

/**
 * Product sales as one bar in three parts: cost of goods, ad spend, and what is left (the
 * estimated contribution after ads). Drawn only when the picture is complete and honest:
 * every figure known, ads in the store's currency, something left over, and the three parts
 * adding up to the sales (within 1%; refunds or items without a cost can break that).
 */
function salesSplit(data: BusinessSummary): ChartPart[] | null {
  const sales = data.product_sales_micros;
  const goods = data.cost_of_goods_micros;
  const ads = data.ad_spend_micros;
  const left = data.estimated_contribution_after_ads_micros;
  if (data.currency === null || data.ad_currency !== data.currency) return null;
  if (sales === null || goods === null || ads === null || left === null) return null;
  if (sales <= 0 || goods < 0 || ads < 0 || left < 0) return null;
  if (Math.abs(goods + ads + left - sales) > sales / 100) return null;
  const part = (name: string, value: number, color: string): ChartPart => ({
    name,
    value,
    color,
    display: formatMoney(value, data.currency!),
  });
  return [
    part('Cost of goods', goods, SERIES_COLORS[0]),
    part('Ad spend', ads, SERIES_COLORS[1]),
    part('Estimated contribution after ads', left, SERIES_COLORS[2]),
  ];
}

const CONFIDENCE_LABEL = {
  confirmed: 'Confirmed',
  likely: 'Likely',
  uncertain: 'Looks related',
} as const;

/**
 * Which campaigns advertise which products, as the API worked it out from evidence. Only
 * confirmed links carry a product's ad spend; the others say why they are less sure.
 */
function AdsAndProducts({
  data,
  money,
}: {
  data: BusinessSummary;
  money: (micros: number | null, currency: string | null) => string;
}) {
  const spend = new Map(data.advertised_products.map((p) => [p.product_id, p]));
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold">Which ads lead to which products</h3>
      <ul className="divide-y">
        {data.product_links.slice(0, 6).map((link) => {
          const product = link.confidence === 'confirmed' ? spend.get(link.product_id) : undefined;
          return (
            <li
              key={`${link.campaign_id}-${link.product_id}`}
              className="flex items-start justify-between gap-3 py-2 text-sm"
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">
                  {link.campaign_name} → {link.product_title}
                </span>
                {link.evidence[0] && (
                  <span className="block text-xs text-muted-foreground">{link.evidence[0]}</span>
                )}
                {product && (
                  <span className="block text-xs text-muted-foreground">
                    {money(product.ad_spend_micros, data.ad_currency)} spent on it
                    {product.contribution_after_ads_micros !== null
                      ? `, ${money(product.contribution_after_ads_micros, data.currency)} estimated contribution after ads`
                      : ''}
                  </span>
                )}
              </span>
              <Badge variant={link.confidence === 'confirmed' ? 'default' : 'secondary'}>
                {CONFIDENCE_LABEL[link.confidence]}
              </Badge>
            </li>
          );
        })}
      </ul>
      {data.unlinked_product_ad_spend_micros !== null &&
        data.unlinked_product_ad_spend_micros > 0 && (
          <p className="mt-2 text-xs text-muted-foreground">
            {money(data.unlinked_product_ad_spend_micros, data.ad_currency)} of product ad spend
            could not be linked to a product in your store.
          </p>
        )}
    </section>
  );
}

/** One labelled figure, for a `<dl>`, with a note under it if given. */
export function Stat({
  label,
  value,
  tone,
  children,
}: {
  label: string;
  value: string;
  tone?: 'negative';
  children?: React.ReactNode;
}) {
  return (
    <div>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd
        className={`mt-1 text-2xl font-bold tabular-nums ${tone === 'negative' ? 'text-destructive' : ''}`}
      >
        {value}
      </dd>
      {children ? <dd className="mt-0.5 text-xs text-muted-foreground">{children}</dd> : null}
    </div>
  );
}
