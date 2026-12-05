import {
  ArrowRightIcon,
  CircleCheckIcon,
  ListChecks,
  MousePointerClick,
  Plug,
  TrendingUp,
  Zap,
} from '@/components/icons';
import {
  ChartLegend,
  OTHER_COLOR,
  SegmentedBar,
  SERIES_COLORS,
  Sparkline,
} from '@/components/charts';
import { Link } from 'react-router';
import { useCurrentUser } from '@/auth/AuthContext';
import { AccountAuditCard } from '@/components/AccountAuditCard';
import { AttentionCard } from '@/components/AttentionCard';
import { BusinessSummaryCard } from '@/components/BusinessSummaryCard';
import {
  CampaignPerformanceCard,
  conversionsByOrigin,
  originParts,
} from '@/components/CampaignPerformanceCard';
import { ConnectionsNote } from '@/components/ConnectionsNote';
import { GrowBar } from '@/components/GrowBar';
import { Metric } from '@/components/Metric';
import { SpendHistoryCard } from '@/components/SpendHistoryCard';
import { ErrorState, LoadingState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  useApprovals,
  useCampaignPerformance,
  useCampaigns,
  useConnections,
} from '@/hooks/queries';
import { usePageTitle } from '@/hooks/usePageTitle';
import { describeApproval } from '@/lib/approvals';
import { usageColor } from '@/lib/plan';
import { formatMoney } from '@/lib/money';

export function OverviewPage() {
  const { user } = useCurrentUser();
  const firstName = user.full_name?.trim().split(/\s+/)[0];
  const campaigns = useCampaigns({ limit: 100, offset: 0 });
  const approvals = useApprovals({ state: 'pending', limit: 5, offset: 0 });
  const connections = useConnections();
  // Not waited for: the page shows as soon as the three above have answered.
  const performance = useCampaignPerformance('day');

  const queries = [campaigns, approvals, connections];
  const isPending = queries.some((q) => q.isPending);
  const failed = queries.find((q) => q.isError);

  if (isPending) {
    return (
      <>
        <Heading firstName={firstName} />
        <LoadingState rows={6} />
      </>
    );
  }
  if (failed || !campaigns.data || !approvals.data || !connections.data) {
    return (
      <>
        <Heading firstName={firstName} />
        <ErrorState
          error={failed?.error}
          onRetry={() => queries.forEach((q) => void q.refetch())}
        />
      </>
    );
  }

  const activeCampaigns = campaigns.data.data.filter((c) => c.status !== 'removed');
  const enabledCount = activeCampaigns.filter((c) => c.status === 'enabled').length;
  const totalSpend = activeCampaigns.reduce((sum, c) => sum + c.spend_month_micros, 0);
  const currency = activeCampaigns[0]?.currency ?? 'USD';
  const waiting = approvals.data.total;

  const connectedCount = connections.data.data.filter((c) => c.status === 'connected').length;
  const connectableCount = connections.data.connectable.length;

  const topSpenders = [...activeCampaigns]
    .sort((a, b) => b.spend_month_micros - a.spend_month_micros)
    .slice(0, 5);
  const maxSpend = Math.max(1, ...topSpenders.map((c) => c.spend_month_micros));

  // Figures by day, Google's or the sample campaigns' (the same request the performance card
  // makes, so nothing extra is fetched). Until they arrive, or with neither, the tiles show
  // the counts instead.
  const daily =
    performance.data &&
    (performance.data.has_google_ads || performance.data.includes_samples) &&
    performance.data.buckets.length > 1
      ? performance.data.buckets
      : null;
  // Only when AdNest created one of the campaigns: its conversions apart from the rest.
  const origin =
    daily && performance.data ? conversionsByOrigin(performance.data.campaigns, daily) : null;

  return (
    <>
      <Heading firstName={firstName} />

      {/* Shown only while nothing is connected: Connections lives in Settings. */}
      <ConnectionsNote className="mb-4" />

      <AttentionCard />

      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          title="Spend this month"
          icon={<TrendingUp className="size-4" />}
          value={totalSpend}
          format={(n) => formatMoney(Math.round(n), currency)}
          caption="across all campaigns"
          chart={<Sparkline values={(daily ?? []).map((b) => b.totals.cost_micros)} />}
        />
        <Metric
          title="Active campaigns"
          icon={<Zap className="size-4" />}
          value={enabledCount}
          caption={`${activeCampaigns.length} total`}
          chart={
            <TileBar
              label="Campaigns"
              parts={[
                { name: 'Running', value: enabledCount, color: SERIES_COLORS[2] },
                {
                  name: 'Paused',
                  value: activeCampaigns.length - enabledCount,
                  color: OTHER_COLOR,
                },
              ]}
            />
          }
        />
        {daily ? (
          // With Google Ads figures by day: the last 30 days' clicks and conversions.
          <>
            <Metric
              title="Clicks"
              icon={<MousePointerClick className="size-4" />}
              value={daily.reduce((sum, b) => sum + b.totals.clicks, 0)}
              format={wholeOrDecimal}
              caption="last 30 days"
              chart={
                <Sparkline values={daily.map((b) => b.totals.clicks)} color={SERIES_COLORS[1]} />
              }
            />
            <Metric
              title="Conversions"
              icon={<CircleCheckIcon className="size-4" />}
              value={daily.reduce((sum, b) => sum + b.totals.conversions, 0)}
              format={wholeOrDecimal}
              caption="last 30 days"
              chart={
                origin ? (
                  <div className="space-y-2">
                    <SegmentedBar label="Conversions" parts={originParts(origin)} />
                    <ChartLegend items={originParts(origin)} />
                  </div>
                ) : (
                  <Sparkline
                    values={daily.map((b) => b.totals.conversions)}
                    color={SERIES_COLORS[2]}
                  />
                )
              }
            />
          </>
        ) : (
          <>
            <Metric
              title="Needs approval"
              icon={<ListChecks className="size-4" />}
              value={waiting}
              caption="waiting for an owner"
            />
            <Metric
              title="Connected systems"
              icon={<Plug className="size-4" />}
              value={connectedCount}
              format={(n) => `${Math.round(n)}/${connectableCount}`}
              caption="Google Ads, Shopify"
              chart={
                <TileBar
                  label="Systems"
                  parts={[
                    { name: 'Connected', value: connectedCount, color: SERIES_COLORS[2] },
                    {
                      name: 'Not connected',
                      value: Math.max(0, connectableCount - connectedCount),
                      color: OTHER_COLOR,
                    },
                  ]}
                />
              }
            />
          </>
        )}
      </div>

      <SpendHistoryCard />

      <CampaignPerformanceCard />

      <BusinessSummaryCard />

      <AccountAuditCard />

      <div className="mt-4 grid gap-3 lg:grid-cols-[1.3fr_1fr]">
        <Card className="p-5">
          <CardHeader className="px-0 pt-0">
            <CardTitle>Spend by campaign</CardTitle>
          </CardHeader>
          <CardContent className="px-0">
            {topSpenders.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No campaigns yet.{' '}
                <Link to="/settings/connections" className="font-medium text-foreground underline">
                  Connect Google Ads
                </Link>{' '}
                to see them here.
              </p>
            ) : (
              <ul className="space-y-3">
                {topSpenders.map((campaign) => (
                  <li key={campaign.id}>
                    <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                      <span className="truncate font-medium">{campaign.name}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {formatMoney(campaign.spend_month_micros, campaign.currency)}
                      </span>
                    </div>
                    <GrowBar
                      percent={(campaign.spend_month_micros / maxSpend) * 100}
                      // Green for a small share of the biggest spender, red for the biggest.
                      color={usageColor(campaign.spend_month_micros, maxSpend)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="p-5">
          <CardHeader className="px-0 pt-0">
            <CardTitle className="flex items-center gap-2">
              Waiting on you
              {waiting > 0 ? <Badge variant="secondary">{waiting}</Badge> : null}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-0">
            {approvals.data.data.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">All caught up.</p>
            ) : (
              <ul className="divide-y">
                {approvals.data.data.map((request) => (
                  <li key={request.id} className="py-2.5 first:pt-0 last:pb-0">
                    <p className="text-sm font-medium">
                      {describeApproval(request)}
                      {request.source !== 'person' ? (
                        <Badge variant="secondary" className="ml-2 align-middle">
                          {request.source === 'ai' ? 'AI' : 'Rule'}
                        </Badge>
                      ) : null}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {request.campaign_name}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <Link
              to="/app/campaigns?view=waiting"
              className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs font-medium hover:bg-foreground/5"
            >
              {waiting > approvals.data.data.length ? `See all ${waiting}` : 'Open approvals'}
              <ArrowRightIcon className="size-3.5" aria-hidden />
            </Link>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

/** Clicks are whole; conversions can be shared between clicks, so up to two decimals. */
const wholeOrDecimal = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** A thin split bar with its key, for a tile whose number is a count of two kinds. */
function TileBar({
  label,
  parts,
}: {
  label: string;
  parts: { name: string; value: number; color: string }[];
}) {
  return (
    <div className="space-y-2">
      <SegmentedBar
        label={label}
        parts={parts.map((part) => ({ ...part, display: String(part.value) }))}
      />
      <ChartLegend
        items={parts
          .filter((part) => part.value > 0)
          .map((part) => ({ ...part, display: String(part.value) }))}
      />
    </div>
  );
}

function Heading({ firstName }: { firstName?: string }) {
  usePageTitle('Overview');
  return (
    <div className="mb-8">
      <h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
        {firstName ? `Welcome back, ${firstName}` : 'Overview'}
      </h1>
    </div>
  );
}
