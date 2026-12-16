import {
  ArrowRightIcon,
  CircleCheckIcon,
  CoinsIcon,
  MegaphoneIcon,
  Plug,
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
import { BusinessSummaryCard } from '@/components/BusinessSummaryCard';
import { conversionsByOrigin, originParts } from '@/components/CampaignPerformanceCard';
import { ConnectionsNote } from '@/components/ConnectionsNote';
import { GrowBar } from '@/components/GrowBar';
import { CompetitiveMapCard } from '@/components/CompetitiveMap';
import { MarketIntelligenceCard } from '@/components/MarketIntelligenceCard';
import { Metric } from '@/components/Metric';
import { formatStage, MoneyFlowCard } from '@/components/MoneyFlowCard';
import { OpportunityRadarCard } from '@/components/OpportunityRadar';
import {
  CampaignHealthCard,
  FlightPlansCard,
  PulseCard,
  RecentActivityCard,
} from '@/components/PulseCards';
import { SpendHistoryCard } from '@/components/SpendHistoryCard';
import { StripeRevenueCard } from '@/components/StripeRevenueCard';
import { ErrorState, LoadingState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  useApprovals,
  useBusinessOutcome,
  useCampaignPerformance,
  useCampaigns,
  useConnections,
} from '@/hooks/queries';
import { usePageTitle } from '@/hooks/usePageTitle';
import { describeApproval } from '@/lib/approvals';
import { formatMoney } from '@/lib/money';

export function OverviewPage() {
  const { user } = useCurrentUser();
  const firstName = user.full_name?.trim().split(/\s+/)[0];
  const campaigns = useCampaigns({ limit: 100, offset: 0 });
  const approvals = useApprovals({ state: 'pending', limit: 5, offset: 0 });
  const connections = useConnections();
  // Not waited for: the page shows as soon as the three above have answered.
  const performance = useCampaignPerformance('day');
  // The business's own results (purchases, booked jobs...) for the tiles, when known.
  const outcome = useBusinessOutcome();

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
  const stageOf = (key: string | null | undefined) =>
    outcome.data?.stages.find((stage) => stage.key === key) ?? null;
  const result = stageOf(outcome.data?.primary_result);
  const value = stageOf(outcome.data?.primary_value);
  const conversionsChart =
    daily && origin ? (
      <div className="space-y-2">
        <SegmentedBar label="Conversions" parts={originParts(origin)} />
        <ChartLegend items={originParts(origin)} />
      </div>
    ) : daily ? (
      <Sparkline values={daily.map((b) => b.totals.conversions)} />
    ) : null;

  return (
    <>
      <Heading firstName={firstName} />

      {/* Shown only while nothing is connected: Connections lives in Settings. */}
      <ConnectionsNote className="mb-4" />

      {/* Business performance first: money in plain words. Clicks, CTR and the audit's
          evidence are on the Campaigns page. */}
      <div className={`grid gap-4 sm:grid-cols-2 ${value ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
        <Metric
          title="Spend this month"
          icon={<CoinsIcon />}
          value={totalSpend}
          format={(n) => formatMoney(Math.round(n), currency)}
          caption="across all campaigns"
          chart={<Sparkline values={(daily ?? []).map((b) => b.totals.cost_micros)} />}
        />
        <Metric
          title="Active campaigns"
          icon={<MegaphoneIcon />}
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
        {result ? (
          // The business's own result, from its profile: purchases, leads, booked jobs...
          <Metric
            title={result.label}
            icon={<CircleCheckIcon />}
            display={formatStage(result)}
            caption={`last 30 days · ${SOURCE_CAPTIONS[result.source]}`}
            chart={result.source === 'google_ads' ? conversionsChart : undefined}
          />
        ) : daily ? (
          // With Google Ads figures by day: the last 30 days' sales or leads (Google's conversions).
          <Metric
            title="Sales or leads"
            icon={<CircleCheckIcon />}
            value={daily.reduce((sum, b) => sum + b.totals.conversions, 0)}
            format={wholeOrDecimal}
            caption="last 30 days"
            chart={conversionsChart}
          />
        ) : (
          <Metric
            title="Connected systems"
            icon={<Plug />}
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
        )}
        {value ? (
          <Metric
            title={value.label}
            icon={<CoinsIcon />}
            display={formatStage(value)}
            caption={`last 30 days · ${SOURCE_CAPTIONS[value.source]}`}
          />
        ) : null}
      </div>

      <MoneyFlowCard className="mt-4" />

      <BusinessSummaryCard />

      {connections.data.data.some((c) => c.provider === 'stripe') ? <StripeRevenueCard /> : null}

      <div className="mt-4 grid gap-4">
        <PulseCard />
        <div className="grid gap-4 lg:grid-cols-2">
          <OpportunityRadarCard />
          <Card className="p-5">
            <CardHeader className="px-0 pt-0">
              <CardTitle className="flex items-center gap-2">
                Waiting on you
                {waiting > 0 ? <Badge variant="secondary">{waiting}</Badge> : null}
              </CardTitle>
            </CardHeader>
            <CardContent className="px-0">
              {approvals.data.data.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <CircleCheckIcon className="size-5" />
                  All caught up.
                </p>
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
              <Button asChild variant="outline" size="sm" className="mt-4">
                <Link to="/app/campaigns?view=waiting">
                  {waiting > approvals.data.data.length ? `See all ${waiting}` : 'Open approvals'}
                  <ArrowRightIcon className="size-3.5" aria-hidden />
                </Link>
              </Button>
            </CardContent>
          </Card>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <FlightPlansCard />
          <CampaignHealthCard />
        </div>
      </div>

      <MarketIntelligenceCard />

      <CompetitiveMapCard />

      <SpendHistoryCard />

      <Card className="mt-4 p-5">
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
              {topSpenders.map((campaign, index) => (
                <li key={campaign.id}>
                  <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                    <span className="truncate font-medium">{campaign.name}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {formatMoney(campaign.spend_month_micros, campaign.currency)}
                    </span>
                  </div>
                  <GrowBar
                    percent={(campaign.spend_month_micros / maxSpend) * 100}
                    color={SERIES_COLORS[index] ?? OTHER_COLOR}
                  />
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <div className="mt-4">
        <RecentActivityCard />
      </div>
    </>
  );
}

const SOURCE_CAPTIONS = {
  google_ads: 'from Google Ads',
  shopify: 'from Shopify',
  zapier: 'sent through Zapier',
} as const;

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
    <div className="mb-8 border-b-2 border-foreground pb-4">
      <h1 className="text-3xl font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
        {firstName ? `Welcome back, ${firstName}` : 'Overview'}
      </h1>
    </div>
  );
}
