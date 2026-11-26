import { CircleDollarSign, ListChecks, Plug, ShieldCheck, Zap } from 'lucide-react';
import { Link } from 'react-router';
import { useCurrentUser } from '@/auth/AuthContext';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { GrowBar } from '@/components/glass/GrowBar';
import { Metric } from '@/components/glass/Metric';
import { LoadingState, ErrorState } from '@/components/states';
import { useApprovals, useBudget, useCampaigns, useConnections, useOrg } from '@/hooks/queries';
import { formatMoney } from '@/lib/money';

const SPEND_BAR_TONES = ['bg-primary', 'bg-chart-2', 'bg-chart-3', 'bg-chart-4', 'bg-chart-5'];

export function OverviewPage() {
  const { user } = useCurrentUser();
  const firstName = user.full_name?.trim().split(/\s+/)[0];
  const org = useOrg();
  const budget = useBudget();
  const campaigns = useCampaigns({ limit: 100, offset: 0 });
  const approvals = useApprovals({ state: 'pending', limit: 5, offset: 0 });
  const connections = useConnections();

  const queries = [org, budget, campaigns, approvals, connections];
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
  if (
    failed ||
    !org.data ||
    !budget.data ||
    !campaigns.data ||
    !approvals.data ||
    !connections.data
  ) {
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
  const currency = budget.data.currency;
  const monthlyBudget = budget.data.monthly_budget_micros;
  const budgetRatio = monthlyBudget ? Math.min(1, totalSpend / monthlyBudget) : null;

  const connectedCount = connections.data.data.filter((c) => c.status === 'connected').length;
  const connectableCount = connections.data.connectable.length;

  const topSpenders = [...activeCampaigns]
    .sort((a, b) => b.spend_month_micros - a.spend_month_micros)
    .slice(0, 5);
  const maxSpend = Math.max(1, ...topSpenders.map((c) => c.spend_month_micros));

  return (
    <>
      <Heading firstName={firstName} />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          title="Monthly budget"
          icon={<CircleDollarSign className="size-4" />}
          value={monthlyBudget ?? undefined}
          format={(n) => formatMoney(Math.round(n), currency)}
          display={monthlyBudget ? undefined : 'Not set'}
          caption={`${formatMoney(totalSpend, currency)} spent this month`}
          tone="teal"
        />
        <Metric
          title="Active campaigns"
          icon={<Zap className="size-4" />}
          value={enabledCount}
          caption={`${activeCampaigns.length} total`}
        />
        <Metric
          title="Needs approval"
          icon={<ListChecks className="size-4" />}
          value={approvals.data.data.length}
          caption="waiting for an owner"
          tone={approvals.data.data.length > 0 ? 'coral' : 'primary'}
        />
        <Metric
          title="Connected systems"
          icon={<Plug className="size-4" />}
          value={connectedCount}
          format={(n) => `${Math.round(n)}/${connectableCount}`}
          caption="Google Ads, Shopify"
        />
      </div>

      <div className="mt-4 grid gap-3 lg:grid-cols-[1.4fr_1fr]">
        <Card className="p-5">
          <CardHeader className="px-0 pt-0">
            <CardTitle>Spend by campaign</CardTitle>
            <CardDescription>Top campaigns this month, by spend.</CardDescription>
          </CardHeader>
          <CardContent className="px-0">
            {topSpenders.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No campaign spend yet this month.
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
                      className={SPEND_BAR_TONES[index % SPEND_BAR_TONES.length]}
                    />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-3">
          <Card className="p-5">
            <CardHeader className="px-0 pt-0">
              <CardTitle>Budget used</CardTitle>
            </CardHeader>
            <CardContent className="px-0">
              {budgetRatio === null ? (
                <p className="text-sm text-muted-foreground">No monthly budget set yet.</p>
              ) : (
                <>
                  <GrowBar
                    percent={budgetRatio * 100}
                    className="bg-chart-2"
                    trackClassName="h-2.5"
                  />
                  <p className="mt-2 text-xs text-muted-foreground">
                    <strong className="font-medium text-foreground">
                      {formatMoney(totalSpend, currency)}
                    </strong>{' '}
                    of {formatMoney(monthlyBudget!, currency)} monthly budget
                  </p>
                </>
              )}
            </CardContent>
          </Card>

          <Card className="p-5">
            <CardHeader className="px-0 pt-0">
              <CardTitle>Approvals</CardTitle>
              <CardDescription>Decisions that need an owner.</CardDescription>
            </CardHeader>
            <CardContent className="px-0">
              <div className="flex items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-chart-2/20 text-chart-2">
                  <ShieldCheck className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {approvals.data.data.length === 0
                      ? 'All caught up'
                      : `${approvals.data.data.length} waiting for review`}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    Budget changes and pause/resume requests
                  </p>
                </div>
                <Link
                  to="/app/approvals"
                  className="shrink-0 rounded-full border border-border px-3 py-1.5 text-xs font-medium hover:bg-foreground/5"
                >
                  Review
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <Card className="p-5">
          <CardHeader className="px-0 pt-0">
            <CardTitle>Workspace</CardTitle>
            <CardDescription>The organization your account belongs to.</CardDescription>
          </CardHeader>
          <CardContent className="px-0 text-sm">
            <p className="font-medium">{org.data.name}</p>
            <p className="mt-1 text-muted-foreground">
              Created {new Date(org.data.created_at).toLocaleDateString()}
            </p>
          </CardContent>
        </Card>
        <Card className="p-5">
          <CardHeader className="px-0 pt-0">
            <CardTitle>Signed in as</CardTitle>
          </CardHeader>
          <CardContent className="px-0 text-sm">
            <p className="font-medium">{user.full_name ?? user.email}</p>
            <p className="mt-1 text-muted-foreground">{user.email}</p>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function Heading({ firstName }: { firstName?: string }) {
  return (
    <div className="mb-6">
      <h1 className="text-3xl font-semibold tracking-tight text-balance">
        {firstName ? `Welcome back, ${firstName}` : 'Command Center'}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Revenue, approvals, and what needs your attention.
      </p>
    </div>
  );
}
