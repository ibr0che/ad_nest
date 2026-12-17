import { useId, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { ChevronDownIcon, ChevronUpIcon, ClockIcon, MegaphoneIcon } from '@/components/icons';
import { useForm, useWatch } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import {
  MAX_CHANGE_PCT,
  SAMPLE_CAMPAIGN_SOURCE,
  type Campaign,
  type CampaignPlan,
  type CreateApprovalInput,
} from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { AccountAuditCard } from '@/components/AccountAuditCard';
import { CampaignDetailsSheet } from '@/components/CampaignDetailsSheet';
import { CampaignPerformanceCard } from '@/components/CampaignPerformanceCard';
import { DeleteCampaignButton } from '@/components/DeleteCampaignButton';
import { FormError, FormField } from '@/components/FormField';
import { PAGE_SIZE, Pagination } from '@/components/Pagination';
import { DataState, EmptyState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  useCampaignPlans,
  useCampaigns,
  useCampaignsBeyond,
  useCreateApproval,
  useWaitingApprovals,
} from '@/hooks/queries';
import { isCampaignView, type CampaignView } from '@/lib/campaignViews';
import { proposeChangeSchema, type ProposeChangeValues } from '@/lib/formSchemas';
import { CAMPAIGN_STATUS_LABELS, errorMessage } from '@/lib/format';
import { formatMoney, inputToMicros } from '@/lib/money';
import { planStanding } from '@/lib/planGroups';
import { WaitingApprovals } from './ApprovalLists';
import { LaunchSection, PlanDetails, PlanRow } from './CampaignPlansPanel';

const number = new Intl.NumberFormat();
/** The most rows the API returns at once. */
const ALL_LIMIT = 100;

/** Brings a form that opens below a long table into view. */
const reveal = (node: HTMLElement | null) => node?.scrollIntoView?.({ block: 'nearest' });

/**
 * The daily budgets one change may set: within MAX_CHANGE_PCT of today's, in whole cents
 * (the same rule the API enforces for everyone). Null when the campaign has no budget.
 */
function budgetRange(current: number | null): { low: number; high: number } | null {
  if (current === null || current <= 0) return null;
  const cent = 10_000;
  return {
    low: Math.ceil((current * (100 - MAX_CHANGE_PCT)) / 100 / cent) * cent,
    high: Math.floor((current * (100 + MAX_CHANGE_PCT)) / 100 / cent) * cent,
  };
}

/** Any member can propose a change; nothing happens to the campaign until an owner approves. */
function ProposeChangeCard({ campaign, onDone }: { campaign: Campaign; onDone: () => void }) {
  const createApproval = useCreateApproval();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<ProposeChangeValues>({
    resolver: zodResolver(proposeChangeSchema),
    defaultValues: { change: 'budget', dailyBudget: '', note: '' },
  });
  const change = useWatch({ control: form.control, name: 'change' });
  const nextStatus = campaign.status === 'enabled' ? 'paused' : 'enabled';
  const range = budgetRange(campaign.daily_budget_micros);

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    const note = values.note ? { note: values.note } : {};
    const input: CreateApprovalInput =
      values.change === 'budget'
        ? {
            kind: 'campaign.set_daily_budget',
            campaign_id: campaign.id,
            daily_budget_micros: inputToMicros(values.dailyBudget) ?? 0,
            ...note,
          }
        : { kind: 'campaign.set_status', campaign_id: campaign.id, status: nextStatus, ...note };
    try {
      await createApproval.mutateAsync(input);
      toast.success('Sent for approval: it is under “Awaiting approval” on this page');
      onDone();
    } catch (error) {
      setFormError(errorMessage(error));
    }
  });

  return (
    <Card ref={reveal} className="mt-6 max-w-2xl">
      <CardHeader>
        <CardTitle>Propose a change to {campaign.name}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">What should change?</legend>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                value="budget"
                autoFocus
                className="size-4 accent-primary"
                {...form.register('change')}
              />
              Change the daily budget
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                value="status"
                className="size-4 accent-primary"
                {...form.register('change')}
              />
              {nextStatus === 'paused' ? 'Pause this campaign' : 'Resume this campaign'}
            </label>
          </fieldset>
          {change === 'budget' ? (
            <div className="max-w-xs">
              <FormField
                label={`New daily budget (${campaign.currency})`}
                inputMode="decimal"
                autoComplete="off"
                error={form.formState.errors.dailyBudget?.message}
                {...form.register('dailyBudget')}
              />
              <p className="mt-1.5 text-xs text-muted-foreground">
                {range
                  ? `From ${formatMoney(range.low, campaign.currency)} to ${formatMoney(range.high, campaign.currency)}: one change may move the budget by up to ${MAX_CHANGE_PCT}%.`
                  : 'This campaign has no daily budget that can be changed.'}
              </p>
            </div>
          ) : null}
          <FormField
            label="Note (optional)"
            autoComplete="off"
            error={form.formState.errors.note?.message}
            {...form.register('note')}
          />
          <FormError message={formError} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? 'Sending…' : 'Send for approval'}
            </Button>
            <Button type="button" variant="outline" onClick={onDone}>
              Cancel
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/** How many are in a tab or a group. */
function Count({ value }: { value: number }) {
  return (
    <span className="rounded-md border bg-muted px-1.5 py-1 text-xs leading-none font-medium text-muted-foreground tabular-nums">
      {number.format(value)}
    </span>
  );
}

/** One group of campaigns under its own heading, with how many are in it. */
function Group({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: React.ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="flex items-center gap-2 text-base font-semibold">
        {title}
        <Count value={count} />
      </h2>
      {children}
    </section>
  );
}

/** A group's campaign rows, a page at a time; the group keeps its own place. */
function PagedRows({ rows }: { rows: React.ReactNode[] }) {
  const [offset, setOffset] = useState(0);
  if (rows.length === 0) return null;
  // A campaign that left the group (paused, resumed, removed) can empty the last page.
  const start = Math.min(offset, Math.floor((rows.length - 1) / PAGE_SIZE) * PAGE_SIZE);
  return (
    <>
      <ul className="divide-y rounded-xl border bg-card">{rows.slice(start, start + PAGE_SIZE)}</ul>
      <Pagination offset={start} total={rows.length} onChange={setOffset} />
    </>
  );
}

/** One of a row's figures; right-aligned from `sm` up, so each column lines up down the list. */
function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="sm:text-right">
      <dt className="text-xs text-muted-foreground xl:whitespace-nowrap">{label}</dt>
      <dd className="text-base font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

/**
 * A campaign that is in Google Ads: its name, whether it is running, and four figures in
 * plain words. A campaign AdNest created from a plan also says whether it can be launched
 * and can show that plan.
 */
function CampaignRow({
  campaign,
  plan,
  onView,
  onPropose,
}: {
  campaign: Campaign;
  plan: CampaignPlan | undefined;
  onView: () => void;
  onPropose: () => void;
}) {
  const [planOpen, setPlanOpen] = useState(false);
  const planId = useId();
  return (
    <li className="space-y-3 p-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-6">
        <div className="flex flex-wrap items-center gap-2 lg:w-60 lg:shrink-0">
          <h3 className="w-full text-base font-semibold">{campaign.name}</h3>
          <Badge variant={campaign.status === 'enabled' ? 'success' : 'secondary'}>
            {CAMPAIGN_STATUS_LABELS[campaign.status]}
          </Badge>
          {campaign.source === SAMPLE_CAMPAIGN_SOURCE ? (
            <Badge variant="outline">Sample</Badge>
          ) : null}
          {plan ? <Badge variant="outline">Made by AdNest</Badge> : null}
        </div>
        <dl className="grid flex-1 grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
          <Figure
            label="Budget a day"
            value={
              campaign.daily_budget_micros === null
                ? '—'
                : formatMoney(campaign.daily_budget_micros, campaign.currency)
            }
          />
          <Figure
            label="Spent this month"
            value={formatMoney(campaign.spend_month_micros, campaign.currency)}
          />
          <Figure label="Clicks" value={number.format(campaign.clicks_month)} />
          <Figure label="Sales or leads" value={number.format(campaign.conversions_month)} />
        </dl>
        <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:justify-end">
          <Button
            variant="ghost"
            size="sm"
            aria-label={`View details of ${campaign.name}`}
            onClick={onView}
          >
            Details
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={campaign.status === 'removed'}
            aria-label={`Propose a change to ${campaign.name}`}
            onClick={onPropose}
          >
            Propose change
          </Button>
          <DeleteCampaignButton campaign={campaign} />
        </div>
      </div>
      {plan ? (
        <div className="space-y-2">
          {campaign.status === 'paused' ? <LaunchSection plan={plan} /> : null}
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={planOpen}
            aria-controls={planId}
            aria-label={`${planOpen ? 'Hide' : 'View'} the Flight Plan behind ${campaign.name}`}
            onClick={() => setPlanOpen(!planOpen)}
          >
            {planOpen ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
            {planOpen ? 'Hide Flight Plan' : 'View Flight Plan'}
          </Button>
          {planOpen ? (
            <div id={planId} className="border-t pt-4">
              <PlanDetails plan={plan} />
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/**
 * The campaigns, in two tabs (the tab is kept in the address, `?view=waiting`):
 * - "In Google Ads": the campaigns themselves, with details, "propose a change" and Delete,
 *   under "Running" and "Paused" (removed campaigns are not listed);
 * - "Awaiting approval", in two groups, each left out when empty:
 *   - "Ready to approve": the changes waiting for a decision, each with a short description
 *     and Approve / Reject for owners (a planned campaign's request also carries its plan),
 *     then the planned campaigns that can be sent for approval;
 *   - "Needs attention before approving": planned campaigns with something to fix first.
 */
export function CampaignsPanel() {
  const { user } = useCurrentUser();
  const isOwner = user.org_role === 'owner';
  const [params, setParams] = useSearchParams();
  const asked = params.get('view');
  const view: CampaignView = isCampaignView(asked) ? asked : 'google';
  const [proposingId, setProposingId] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Campaign | null>(null);
  // Every campaign is needed to sort them by status. Only an organization with more than one
  // request returns asks for the rest.
  const campaigns = useCampaigns({ limit: ALL_LIMIT, offset: 0 });
  const beyond = useCampaignsBeyond(ALL_LIMIT, campaigns.data?.total ?? 0);
  // A removed campaign is gone from Google Ads for good, so it is not listed.
  const listed = [...(campaigns.data?.data ?? []), ...(beyond.data ?? [])].filter(
    (campaign) => campaign.status !== 'removed',
  );
  const running = listed.filter((campaign) => campaign.status === 'enabled');
  const paused = listed.filter((campaign) => campaign.status === 'paused');
  const waiting = useWaitingApprovals();
  const waitingIds = new Set((waiting.data?.data ?? []).map((request) => request.id));
  const waitingTotal = waiting.data?.total ?? 0;
  // The plans only add to the page: if they cannot be read, the rest still shows.
  const plans = useCampaignPlans().data?.data ?? [];
  // A plan whose request is listed is shown inside that request's card, not a second time.
  const listedWithRequest = (plan: CampaignPlan) =>
    plan.status === 'proposed' &&
    plan.approval_request_id !== null &&
    waitingIds.has(plan.approval_request_id);
  const ready = plans.filter(
    (plan) => planStanding(plan).group === 'ready' && !listedWithRequest(plan),
  );
  const attention = plans.filter((plan) => planStanding(plan).group === 'attention');
  const made = plans.filter((plan) => plan.status === 'created');
  // Created in Google Ads, but no sync has copied the campaign yet: it has no row of its own.
  // One whose campaign has since left Google Ads is not listed, like a removed campaign.
  const notSynced = made.filter(
    (plan) => !plan.launch || (plan.launch.campaign_id === null && !plan.launch.gone),
  );
  const planOf = (campaign: Campaign) =>
    made.find((plan) => plan.launch?.campaign_id === campaign.id);
  const showRequests = waitingTotal > 0 || waiting.isError;
  const waitingCount = waitingTotal + ready.length + attention.length;
  const inGoogleCount = campaigns.data ? listed.length + notSynced.length : null;
  // Looked up on every render, so the form always sees the campaign's current status.
  const proposing = listed.find((campaign) => campaign.id === proposingId);
  const rowsOf = (group: Campaign[]) =>
    group.map((campaign) => (
      <CampaignRow
        key={campaign.id}
        campaign={campaign}
        plan={planOf(campaign)}
        onView={() => setViewing(campaign)}
        onPropose={() => setProposingId(campaign.id)}
      />
    ));

  return (
    <>
      <Tabs
        value={view}
        onValueChange={(next) =>
          setParams(next === 'google' ? {} : { view: next }, { replace: true })
        }
        className="gap-4"
      >
        {/* Scrolls sideways on its own when the tabs do not fit, instead of widening the page. */}
        <TabsList className="h-auto max-w-full justify-start overflow-x-auto [scrollbar-width:none] group-data-horizontal/tabs:h-auto *:shrink-0">
          <TabsTrigger value="google" className="gap-2 px-4 py-1.5">
            <MegaphoneIcon aria-hidden />
            In Google Ads
            {inGoogleCount === null ? null : <Count value={inGoogleCount} />}
          </TabsTrigger>
          <TabsTrigger value="waiting" className="gap-2 px-4 py-1.5">
            <ClockIcon aria-hidden />
            Awaiting approval
            <Count value={waitingCount} />
          </TabsTrigger>
        </TabsList>
        <TabsContent value="google" className="space-y-8 text-base">
          <DataState query={campaigns}>
            {() => {
              return (
                <>
                  {listed.length === 0 && notSynced.length === 0 ? (
                    <EmptyState
                      icon={<MegaphoneIcon className="size-8 text-muted-foreground" aria-hidden />}
                      title="No campaigns yet"
                      description="Connect your Google Ads account and sync it in Settings, under Connections, to see your campaigns here."
                      action={
                        <Button asChild variant="outline" size="sm">
                          <Link to="/settings/connections">View connections</Link>
                        </Button>
                      }
                    />
                  ) : (
                    <>
                      {running.length > 0 ? (
                        <Group title="Running" count={running.length}>
                          <PagedRows rows={rowsOf(running)} />
                        </Group>
                      ) : null}
                      {paused.length > 0 || notSynced.length > 0 ? (
                        <Group title="Paused" count={paused.length + notSynced.length}>
                          {/* Created paused in Google Ads; no sync has copied them yet. */}
                          {notSynced.length > 0 ? (
                            <ul className="space-y-3">
                              {notSynced.map((plan) => (
                                <PlanRow key={plan.id} plan={plan} canManage={isOwner} />
                              ))}
                            </ul>
                          ) : null}
                          <PagedRows rows={rowsOf(paused)} />
                        </Group>
                      ) : null}
                      {beyond.isError ? (
                        <p className="text-sm text-muted-foreground">
                          Only the first {ALL_LIMIT} campaigns could be read. Reload the page to try
                          again.
                        </p>
                      ) : null}
                      {listed.some((campaign) => campaign.source === SAMPLE_CAMPAIGN_SOURCE) ? (
                        <p className="text-sm text-muted-foreground">
                          Campaigns marked Sample are made-up examples, not real advertising.
                        </p>
                      ) : null}
                    </>
                  )}
                  {proposing ? (
                    // The key gives each campaign a fresh form.
                    <ProposeChangeCard
                      key={proposing.id}
                      campaign={proposing}
                      onDone={() => setProposingId(null)}
                    />
                  ) : null}
                </>
              );
            }}
          </DataState>
          {/* The detailed figures (clicks, cost per result) and the audit's evidence. */}
          <CampaignPerformanceCard />
          <AccountAuditCard />
        </TabsContent>
        <TabsContent value="waiting" className="space-y-8 text-base">
          {showRequests || ready.length > 0 ? (
            <Group title="Ready to approve" count={waitingTotal + ready.length}>
              {showRequests ? (
                <WaitingApprovals
                  extra={(request) => {
                    const plan = plans.find(
                      (candidate) =>
                        candidate.status === 'proposed' &&
                        candidate.approval_request_id === request.id,
                    );
                    return plan ? <PlanRow bare plan={plan} canManage={isOwner} /> : null;
                  }}
                />
              ) : null}
              {ready.length > 0 ? (
                <ul className="space-y-3">
                  {ready.map((plan) => (
                    <PlanRow key={plan.id} plan={plan} canManage={isOwner} />
                  ))}
                </ul>
              ) : null}
            </Group>
          ) : null}
          {attention.length > 0 ? (
            <Group title="Needs attention before approving" count={attention.length}>
              <ul className="space-y-3">
                {attention.map((plan) => (
                  <PlanRow key={plan.id} plan={plan} canManage={isOwner} />
                ))}
              </ul>
            </Group>
          ) : null}
          {waitingCount === 0 && !showRequests && !waiting.isPending ? (
            <EmptyState
              icon={<ClockIcon className="size-8 text-muted-foreground" aria-hidden />}
              title="Nothing is awaiting approval"
              description="Changes to your campaigns and new campaigns AdNest planned wait here until an owner approves them."
            />
          ) : null}
        </TabsContent>
      </Tabs>
      <CampaignDetailsSheet campaign={viewing} onClose={() => setViewing(null)} />
    </>
  );
}
