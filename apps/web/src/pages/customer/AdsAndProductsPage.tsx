import {
  MegaphoneIcon,
  MousePointerClick,
  ShoppingBagIcon,
  TrendingUp,
  Zap,
} from '@/components/icons';
import { Navigate, useSearchParams } from 'react-router';
import { Metric } from '@/components/Metric';
import { PageHeader } from '@/components/PageHeader';
import { PAGE_SIZE } from '@/components/Pagination';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCampaigns, useProducts } from '@/hooks/queries';
import { formatMoney } from '@/lib/money';
import { CampaignsPanel } from './CampaignsPage';
import { createPath, CREATE_VIEWS, type CreateView } from './CreatePage';
import { ProductsPanel } from './ProductsPage';

const number = new Intl.NumberFormat();

/** The number beside a tab's name; nothing until it is known. */
function Count({ value }: { value: number | undefined }) {
  if (value === undefined) return null;
  return (
    <span className="rounded-full bg-foreground/10 px-1.5 py-0.5 text-xs leading-none font-semibold tabular-nums">
      {number.format(value)}
    </span>
  );
}

/**
 * The Campaigns page: what the business advertises and what it sells, the month's totals on
 * top, then the campaigns and the products as two views of one list area. The view is kept
 * in the address (`?view=products`) so a link can open either. Ad ideas, landing pages and
 * campaign plans used to be tabs here and are now on the Create page; their old addresses
 * (`?view=ideas|pages|plans`) go there.
 */
export function AdsAndProductsPage() {
  const [params, setParams] = useSearchParams();
  const asked = params.get('view');
  const moved = CREATE_VIEWS.includes(asked as CreateView) ? (asked as CreateView) : null;
  const view = asked === 'products' ? 'products' : 'campaigns';
  // The same requests the two panels make first, so each is fetched once.
  const campaigns = useCampaigns({ limit: 100, offset: 0 });
  const products = useProducts({ limit: PAGE_SIZE, offset: 0 });

  const live = campaigns.data?.data.filter((c) => c.status !== 'removed') ?? [];
  const running = live.filter((c) => c.status === 'enabled').length;
  const spend = live.reduce((sum, c) => sum + c.spend_month_micros, 0);
  const clicks = live.reduce((sum, c) => sum + c.clicks_month, 0);
  const currency = live[0]?.currency ?? 'USD';
  const unknown = campaigns.data ? undefined : '—';

  if (moved) return <Navigate to={createPath(moved)} replace />;

  return (
    <>
      <PageHeader title="Campaigns" />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          title="Campaigns running"
          icon={<Zap className="size-4" />}
          value={running}
          display={unknown}
          caption={campaigns.data ? `of ${live.length} in total` : undefined}
        />
        <Metric
          title="Spend this month"
          icon={<TrendingUp className="size-4" />}
          value={spend}
          display={unknown}
          format={(n) => formatMoney(Math.round(n), currency)}
          caption="across all campaigns"
        />
        <Metric
          title="Clicks this month"
          icon={<MousePointerClick className="size-4" />}
          value={clicks}
          display={unknown}
          format={(n) => number.format(Math.round(n))}
          caption="across all campaigns"
        />
        <Metric
          title="Products"
          icon={<ShoppingBagIcon className="size-4" />}
          value={products.data?.total ?? 0}
          display={products.data ? undefined : '—'}
          caption="from your store"
        />
      </div>

      <Tabs
        value={view}
        onValueChange={(next) =>
          setParams(next === 'campaigns' ? {} : { view: next }, { replace: true })
        }
        className="gap-4"
      >
        {/* Scrolls sideways on its own when the tabs do not fit, instead of widening the page. */}
        <TabsList className="h-auto max-w-full justify-start overflow-x-auto rounded-full p-1 [scrollbar-width:none] group-data-horizontal/tabs:h-auto *:shrink-0">
          <TabsTrigger value="campaigns" className="gap-2 rounded-full px-4 py-1.5">
            <MegaphoneIcon aria-hidden />
            Campaigns
            <Count value={campaigns.data?.total} />
          </TabsTrigger>
          <TabsTrigger value="products" className="gap-2 rounded-full px-4 py-1.5">
            <ShoppingBagIcon aria-hidden />
            Products
            <Count value={products.data?.total} />
          </TabsTrigger>
        </TabsList>
        <TabsContent value="campaigns" className="text-base">
          <CampaignsPanel />
        </TabsContent>
        <TabsContent value="products" className="text-base">
          <ProductsPanel />
        </TabsContent>
      </Tabs>
    </>
  );
}
