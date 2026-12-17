import type { Campaign, Pulse } from '@adnest/shared';
import type { ReactNode } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { useCurrentUser } from '@/auth/AuthContext';
import {
  ChartLegend,
  OTHER_COLOR,
  SegmentedBar,
  SERIES_COLORS,
  Sparkline,
} from '@/components/charts';
import { conversionsByOrigin, originParts } from '@/components/CampaignPerformanceCard';
import { ConnectionsNote } from '@/components/ConnectionsNote';
import { ArrowRightIcon, TriangleAlert } from '@/components/icons';
import { LocalNav } from '@/components/LocalNav';
import { Metric } from '@/components/Metric';
import { formatStage } from '@/components/MoneyFlowCard';
import { NestMark } from '@/components/NestMark';
import { RecentActivityCard, REVIEW_PATH, VERDICT } from '@/components/PulseCards';
import { ErrorState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useApprovals,
  useBusinessOutcome,
  useCampaignPerformance,
  useCampaigns,
  useConnections,
  usePulse,
} from '@/hooks/queries';
import { usePageTitle } from '@/hooks/usePageTitle';
import { formatMoney } from '@/lib/money';

/** The Overview's three views, each at its own address. */
export const OVERVIEW_VIEWS = [
  { to: '/app', label: 'Summary' },
  { to: '/app/performance', label: 'Performance' },
  { to: '/app/insights', label: 'Insights' },
] as const;

// The same requests the workspace prefetch makes (usePrefetchWorkspace), so nothing is asked twice.
export const ALL_CAMPAIGNS = { limit: 100, offset: 0 };
const FEW_WAITING = { state: 'pending' as const, limit: 5, offset: 0 };

/**
 * The Overview's frame: the greeting with AdNest's nest lines cropped into the far edge (their
 * own space, never behind text or controls; left out on phones), the views' navigation, then
 * the chosen view.
 */
export function OverviewPage() {
  const { user } = useCurrentUser();
  const { pathname } = useLocation();
  const firstName = user.full_name?.trim().split(/\s+/)[0];
  return (
    <>
      <div className="mb-6 flex items-end justify-between gap-6 border-b-2 border-foreground pb-4">
        <h1 className="min-w-0 text-3xl font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
          {firstName ? `Welcome back, ${firstName}` : 'Overview'}
        </h1>
        <div className="relative -mb-4 hidden h-24 w-56 shrink-0 overflow-hidden sm:block lg:w-80">
          <NestMark className="absolute -top-6 -right-12 h-44 w-auto" />
        </div>
      </div>
      <LocalNav
        label="Overview views"
        className="mb-6"
        items={OVERVIEW_VIEWS.map((view) => ({ ...view, current: pathname === view.to }))}
      />
      <Outlet />
    </>
  );
}

/**
 * Summary, in reading order: how the ads are doing, the one thing that most needs the owner,
 * then this month's figures (each opening its explanation). Each part shows as soon as its
 * own data is in; the space is held so nothing moves under the pointer.
 */
export function OverviewSummary() {
  usePageTitle('Overview');
  const campaigns = useCampaigns(ALL_CAMPAIGNS);
  const approvals = useApprovals(FEW_WAITING);
  const connections = useConnections();

  const base = [campaigns, connections];
  if (base.some((q) => q.isPending)) return <SummarySkeleton />;
  const failed = base.find((q) => q.isError);
  if (failed || !campaigns.data || !connections.data) {
    return (
      <ErrorState error={failed?.error} onRetry={() => base.forEach((q) => void q.refetch())} />
    );
  }

  const activeCampaigns = campaigns.data.data.filter((c) => c.status !== 'removed');
  const hasGoogleAds = connections.data.data.some((c) => c.provider === 'google_ads');
  // A new owner: one way forward, not the same "connect" message on every empty card.
  if (!hasGoogleAds && activeCampaigns.length === 0) {
    return (
      <div className="grid gap-6">
        <ConnectionsNote />
        <WaitingLine waiting={approvals.data?.total} />
      </div>
    );
  }

  return (
    <div className="grid gap-10">
      <ConnectionsNote />
      <Lead waiting={approvals.data?.total} approvalsFailed={approvals.isError} />
      <Figures campaigns={activeCampaigns} />
      <RecentActivityCard />
    </div>
  );
}

/** Held space while the Summary's first answers arrive, in the shape of what follows. */
function SummarySkeleton() {
  return (
    <div role="status" aria-label="Loading" className="grid gap-10">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-h-32 space-y-3">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-2/3" />
        </div>
        <Skeleton className="min-h-32" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-40" />
        ))}
      </div>
    </div>
  );
}

/** The account's verdict beside the next step. Both read the Pulse, asked for once. */
function Lead({ waiting, approvalsFailed }: { waiting?: number; approvalsFailed: boolean }) {
  const pulse = usePulse();
  const data = pulse.data;
  // The most urgent thing the Pulse found, unless it is the waiting changes already shown.
  const top = data?.attention.find((item) => item.severity === 'urgent') ?? data?.attention[0];
  const attention = top && top.review !== 'approvals' ? top : null;

  return (
    <section className="grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="min-h-32">
        <h2 className="text-sm font-medium text-muted-foreground">How your ads are doing</h2>
        {pulse.isPending ? (
          <div className="mt-3 space-y-2">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-2/3" />
          </div>
        ) : pulse.isError || !data ? (
          <p className="mt-3 text-sm text-muted-foreground">
            AdNest could not read this right now.{' '}
            <button
              type="button"
              className="font-medium text-brand underline-offset-4 hover:underline"
              onClick={() => void pulse.refetch()}
            >
              Try again
            </button>
          </p>
        ) : (
          <>
            <p className="mt-2 text-2xl leading-snug font-semibold tracking-tight text-balance sm:text-[1.75rem]">
              <Badge variant={VERDICT_TONE[data.doing.verdict]} className="mr-2 align-middle">
                {VERDICT[data.doing.verdict]}
              </Badge>
              {data.doing.headline}
            </p>
            {data.includes_samples ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Includes made-up figures for the sample campaigns.
              </p>
            ) : null}
            <Link
              to="/app/insights"
              className="press mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand underline-offset-4 hover:underline"
            >
              See the full Pulse
              <ArrowRightIcon className="size-3.5" aria-hidden />
            </Link>
          </>
        )}
      </div>

      <div className="min-h-32 lg:border-l lg:pl-8">
        <h2 className="text-sm font-medium text-muted-foreground">Next step</h2>
        <div className="mt-2 space-y-4">
          {approvalsFailed ? (
            <p className="text-sm text-muted-foreground">
              The waiting changes could not be read.{' '}
              <Link to="/app/campaigns?view=waiting" className="font-medium text-brand">
                Open them on Campaigns
              </Link>
            </p>
          ) : waiting === undefined ? (
            <Skeleton className="h-10 w-full" />
          ) : (
            <WaitingLine waiting={waiting} />
          )}
          {attention ? (
            <p className="flex gap-2 text-sm">
              {attention.severity === 'urgent' ? (
                <TriangleAlert className="warning-icon mt-0.5 size-4 shrink-0" aria-hidden />
              ) : null}
              <span className="min-w-0">
                {attention.review ? (
                  <Link to={REVIEW_PATH[attention.review]} className="font-medium hover:underline">
                    {attention.title}
                  </Link>
                ) : (
                  <span className="font-medium">{attention.title}</span>
                )}
                {attention.detail ? (
                  <span className="block text-xs text-muted-foreground">{attention.detail}</span>
                ) : null}
              </span>
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}

/** The verdict's colour, always beside its word: green good, amber worth a look, else quiet. */
const VERDICT_TONE: Record<Pulse['doing']['verdict'], 'success' | 'warning' | 'secondary'> = {
  better: 'success',
  steady: 'secondary',
  worse: 'warning',
  unknown: 'secondary',
};

/** Whether anything waits for a decision: a clear count and one action, or a quiet line. */
function WaitingLine({ waiting }: { waiting?: number }) {
  if (!waiting) {
    return waiting === 0 ? (
      <p className="text-sm text-muted-foreground">
        All caught up: nothing is waiting for your decision.
      </p>
    ) : null;
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="min-w-0 flex-1 text-lg font-semibold">
        {waiting === 1
          ? '1 change is waiting for your decision'
          : `${waiting} changes are waiting for your decision`}
      </p>
      <Button asChild className="press">
        <Link to="/app/campaigns?view=waiting">Review changes</Link>
      </Button>
    </div>
  );
}

/** This month's figures; each tile opens the view that explains it. */
function Figures({ campaigns }: { campaigns: Campaign[] }) {
  // Not waited for: the tiles show at once and their charts fill in when these arrive.
  const performance = useCampaignPerformance('day');
  // The business's own results (purchases, booked jobs...) for the tiles, when known.
  const outcome = useBusinessOutcome();

  const enabledCount = campaigns.filter((c) => c.status === 'enabled').length;
  const totalSpend = campaigns.reduce((sum, c) => sum + c.spend_month_micros, 0);
  const currency = campaigns[0]?.currency ?? 'USD';

  // Figures by day, Google's or the sample campaigns'. Until they arrive the tiles show without
  // their charts.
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

  let resultTile: ReactNode = null;
  if (result) {
    // The business's own result, from its profile: purchases, leads, booked jobs...
    resultTile = (
      <Metric
        title={result.label}
        to="/app/performance"
        display={formatStage(result)}
        caption={`last 30 days · ${SOURCE_CAPTIONS[result.source]}`}
        chart={result.source === 'google_ads' ? conversionsChart : undefined}
      />
    );
  } else if (outcome.data) {
    // Unknown is never shown as zero: nothing measures results yet (ads for visibility).
    resultTile = (
      <Metric
        title="Sales or leads"
        display="Not measured"
        caption={outcome.data.missing[0]?.how ?? 'No sales or leads are tracked yet.'}
      />
    );
  } else if (outcome.isError && daily) {
    // The business's results could not be read: Google's conversions for the last 30 days.
    resultTile = (
      <Metric
        title="Sales or leads"
        to="/app/performance"
        value={daily.reduce((sum, b) => sum + b.totals.conversions, 0)}
        format={wholeOrDecimal}
        caption="last 30 days · from Google Ads"
        chart={conversionsChart}
      />
    );
  } else if (outcome.isPending) {
    // Its place is held, so the other tiles do not move when it arrives.
    resultTile = <Skeleton className="min-h-32 rounded-xl" />;
  }

  return (
    <section aria-label="This month">
      <div className={`grid gap-4 sm:grid-cols-2 ${value ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
        <Metric
          title="Spend this month"
          to="/app/performance"
          value={totalSpend}
          format={(n) => formatMoney(Math.round(n), currency)}
          caption="across all campaigns"
          chart={<Sparkline values={(daily ?? []).map((b) => b.totals.cost_micros)} />}
        />
        <Metric
          title="Active campaigns"
          to="/app/campaigns"
          value={enabledCount}
          caption={`${campaigns.length} total`}
          chart={
            <TileBar
              label="Campaigns"
              parts={[
                { name: 'Running', value: enabledCount, color: SERIES_COLORS[2] },
                { name: 'Paused', value: campaigns.length - enabledCount, color: OTHER_COLOR },
              ]}
            />
          }
        />
        {resultTile}
        {value ? (
          <Metric
            title={value.label}
            to="/app/performance"
            display={formatStage(value)}
            caption={`last 30 days · ${SOURCE_CAPTIONS[value.source]}`}
          />
        ) : null}
      </div>
    </section>
  );
}

/** Conversions can be shared between clicks, so up to two decimals. */
const wholeOrDecimal = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

const SOURCE_CAPTIONS = {
  google_ads: 'from Google Ads',
  shopify: 'from Shopify',
  zapier: 'sent through Zapier',
} as const;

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
