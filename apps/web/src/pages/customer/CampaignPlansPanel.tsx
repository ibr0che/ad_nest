import { useId, useState } from 'react';
import { UsageNote } from '@/components/UsageNote';
import { UpgradePrompt } from '@/components/UpgradePrompt';
import type { CampaignPlan, PlanBiddingStrategy } from '@adnest/shared';
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CircleCheck,
  CircleDashed,
  ClipboardList,
} from '@/components/icons';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { useCurrentUser } from '@/auth/AuthContext';
import { DiscardPlanButton } from '@/components/DiscardPlanButton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  useCampaignPlans,
  useCreateApproval,
  useProposeCampaignPlan,
  useGenerateCampaignPlan,
  useProducts,
  usePlanAllows,
} from '@/hooks/queries';
import { errorMessage, formatDateTime } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { planSize, planStanding } from '@/lib/planGroups';
import { PlanEditor } from './PlanEditor';

const SELECT =
  'h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const BIDDING_LABELS: Record<PlanBiddingStrategy, string> = {
  maximize_clicks: 'Maximize clicks',
  maximize_conversions: 'Maximize conversions',
  target_cpa: 'Target cost per conversion',
};

/**
 * Where the plans are listed: the Campaigns page's "Awaiting approval" tab, sorted by what
 * they need next.
 */
export const PLANS_LIST_PATH = '/app/campaigns?view=waiting';

/**
 * The Create page's "New campaign" tab: the form that asks AdNest to plan a Search campaign
 * from the owner's words. The plans themselves are listed on the Campaigns page, sorted into
 * ready to approve and needing attention.
 */
export function CampaignPlansPanel() {
  const { user } = useCurrentUser();
  const isOwner = user.org_role === 'owner';
  const plans = useCampaignPlans();
  const waiting = plans.data?.data.filter((plan) => plan.status !== 'created').length ?? 0;
  return (
    <div className="space-y-4">
      {isOwner ? <WritePlan /> : null}
      <p className="text-sm">
        {isOwner ? null : 'An owner can ask AdNest to plan a new campaign. '}
        {waiting > 0
          ? `${waiting} planned campaign${waiting === 1 ? ' is' : 's are'} on the `
          : 'Planned campaigns are listed on the '}
        <Link to={PLANS_LIST_PATH} className="font-medium underline">
          Campaigns
        </Link>{' '}
        page, sorted into ready to approve and needing attention.
      </p>
    </div>
  );
}

function WritePlan() {
  const products = useProducts({ limit: 100, offset: 0 });
  const generate = useGenerateCampaignPlan();
  const [brief, setBrief] = useState('');
  const [productId, setProductId] = useState('');

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (brief.trim().length < 5) return;
    generate.mutate(
      { brief: brief.trim(), product_id: productId || null },
      {
        onSuccess: (plan) => {
          setBrief('');
          toast.success(
            plan.status === 'proposed'
              ? 'Campaign planned and sent for approval: approve it on the Campaigns page'
              : 'Campaign planned: review it on the Campaigns page',
          );
        },
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  }

  return (
    <Card className="p-5">
      <CardHeader className="px-0 pt-0">
        <CardTitle className="flex items-center gap-2">
          <ClipboardList className="size-5" aria-hidden />
          Plan a new campaign
        </CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        <form onSubmit={submit} className="grid gap-3">
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">What should the campaign do?</span>
            <textarea
              value={brief}
              onChange={(event) => setBrief(event.target.value)}
              maxLength={1000}
              rows={3}
              placeholder="For example: get more online orders for our snowboards from beginners"
              className="w-full rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm dark:bg-input/30"
            />
          </label>
          {(products.data?.data.length ?? 0) > 0 ? (
            <label className="space-y-1 text-sm md:max-w-sm">
              <span className="text-muted-foreground">For one product (optional)</span>
              <select
                className={SELECT}
                value={productId}
                onChange={(event) => setProductId(event.target.value)}
              >
                <option value="">The whole business</option>
                {(products.data?.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={brief.trim().length < 5 || generate.isPending}>
              {generate.isPending ? 'Planning… (up to a minute)' : 'Build the plan'}
            </Button>
            <p className="text-xs text-muted-foreground">
              A plan to review: nothing is created in Google Ads.
            </p>
            <UsageNote limit="maxAIUsage" label="AI requests" className="w-full" />
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Keywords({ list }: { list: CampaignPlan['plan']['negative_keywords'] }) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {list.map((k) => (
        <li key={`${k.match_type}-${k.text}`}>
          <Badge variant="outline" className="font-normal">
            {k.match_type === 'exact' ? `[${k.text}]` : `"${k.text}"`}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

/**
 * One planned campaign as a short row: its name, where it stands, and the few facts a person
 * needs to decide (what it costs a day, where it shows, how big it is). Everything else
 * (bidding, keywords, the ads, AdNest's checks) opens with "View plan".
 */
export function PlanRow({
  plan: record,
  canManage,
  bare = false,
}: {
  plan: CampaignPlan;
  canManage: boolean;
  /**
   * Only the plan's own controls and details, for inside the card of the request that asks
   * to create it (which already names it and carries Approve and Reject).
   */
  bare?: boolean;
}) {
  const canCreateInGoogle = usePlanAllows('CAMPAIGN_CREATION', 'GOOGLE_ADS_WRITE');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const propose = useProposeCampaignPlan();
  const titleId = useId();
  const detailsId = useId();
  const { plan } = record;
  const standing = planStanding(record);
  const blocked = standing.blockers.length > 0;
  const reasons = [...standing.blockers, ...standing.warnings];
  const edit = () => {
    setOpen(true);
    setEditing(true);
  };

  const controls = (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {canManage && record.status === 'draft' && !blocked ? (
          canCreateInGoogle === false ? (
            <UpgradePrompt compact capabilities={['CAMPAIGN_CREATION', 'GOOGLE_ADS_WRITE']}>
              Create the plan in Google Ads, paused, after your approval.
            </UpgradePrompt>
          ) : (
            <Button
              size="sm"
              variant="approve"
              disabled={propose.isPending}
              onClick={() =>
                propose.mutate(record.id, {
                  onSuccess: () =>
                    toast.success('Sent for approval: approve it at the top of this page'),
                  onError: (error) => toast.error(errorMessage(error)),
                })
              }
            >
              {propose.isPending ? 'Checking with Google…' : 'Create in Google Ads (paused)'}
            </Button>
          )
        ) : null}
        {canManage && record.status !== 'created' ? (
          <Button size="sm" variant={blocked ? 'default' : 'outline'} onClick={edit}>
            Edit plan
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={() => {
            setOpen(!open);
            setEditing(false);
          }}
        >
          {open ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
          {open ? 'Hide plan' : 'View plan'}
        </Button>
        {canManage ? <DiscardPlanButton plan={record} /> : null}
        {canManage && record.status === 'proposed' ? (
          <p className="basis-full text-xs text-muted-foreground">
            Saving a change takes the plan off the approval list until you send it again.
          </p>
        ) : null}
      </div>

      {open ? (
        <div id={detailsId} className="border-t pt-4">
          {editing ? (
            <PlanEditor plan={record} onDone={() => setEditing(false)} />
          ) : (
            <PlanDetails plan={record} />
          )}
        </div>
      ) : null}
    </>
  );
  if (bare) return <div className="space-y-3 border-t pt-3">{controls}</div>;

  return (
    <li>
      <article aria-labelledby={titleId} className="space-y-3 rounded-lg border bg-card p-4">
        <header className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id={titleId} className="text-base font-semibold">
              {plan.name}
            </h3>
            {record.status === 'proposed' ? <Badge>Waiting for your approval</Badge> : null}
            {record.status === 'created' ? <Badge variant="secondary">Paused</Badge> : null}
            {record.status === 'draft' && standing.group === 'attention' ? (
              <Badge variant="warning">Needs attention</Badge>
            ) : null}
            {record.status === 'draft' && standing.group === 'ready' ? (
              <Badge variant="success">Ready</Badge>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">
            {plan.daily_budget_micros === null
              ? 'No budget yet'
              : `${formatMoney(plan.daily_budget_micros, plan.currency)} a day`}{' '}
            · {plan.locations.length > 0 ? plan.locations.join(', ') : 'No locations yet'} ·{' '}
            {planSize(record)}
          </p>
        </header>

        {record.status === 'draft' && reasons.length > 0 ? (
          <div className="text-sm">
            <p className="font-medium">
              {blocked ? 'Before this can be approved:' : 'Worth checking before approving:'}
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
              {reasons.map((reason, i) => (
                <li key={`${reason}-${i}`}>{reason}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {record.status === 'proposed' ? (
          <p className="text-sm">
            Waiting for an owner’s approval. Nothing has been created in Google Ads yet.
          </p>
        ) : null}
        {record.status === 'created' ? <LaunchSection plan={record} /> : null}

        {controls}
      </article>
    </li>
  );
}

/**
 * The whole plan, for someone who wants to read it: what code decided (budget, bidding,
 * where), the checklist, each ad group with its keywords and ad, and AdNest's checks.
 */
export function PlanDetails({ plan: record }: { plan: CampaignPlan }) {
  const { plan, checks } = record;
  const ready = checks.launch_requirements.filter((r) => r.done).length;
  return (
    <div className="space-y-5">
      <p className="text-xs text-muted-foreground">
        “{record.brief}” · {formatDateTime(record.created_at)} · written by {record.model}
        {record.created_by === null ? ' · started by Autopilot' : ''}
        {record.edited_at ? ` · changed by an owner ${formatDateTime(record.edited_at)}` : ''}
      </p>
      <p className="text-sm">{plan.summary}</p>

      <div className="grid gap-4 md:grid-cols-2">
        <Section title="Budget">
          <p className="text-sm font-medium">
            {plan.daily_budget_micros === null
              ? 'Not set'
              : `${formatMoney(plan.daily_budget_micros, plan.currency)} a day`}
          </p>
          <p className="text-xs text-muted-foreground">{plan.budget_why}</p>
        </Section>
        <Section title="Bidding">
          <p className="text-sm font-medium">
            {BIDDING_LABELS[plan.bidding.strategy]}
            {plan.bidding.target_cpa_micros !== null
              ? `: ${formatMoney(plan.bidding.target_cpa_micros, plan.currency)}`
              : ''}
          </p>
          <p className="text-xs text-muted-foreground">{plan.bidding.why}</p>
        </Section>
        <Section title="Where and how">
          <p className="text-sm">
            {plan.locations.length > 0 ? plan.locations.join(', ') : 'No locations yet'} ·{' '}
            {plan.languages.join(', ')} · Google Search only
          </p>
          <p className="break-all text-xs text-muted-foreground">
            Ads lead to {plan.final_url ?? 'no page yet'}
          </p>
        </Section>
        <Section title={`Ready to launch: ${ready} of ${checks.launch_requirements.length}`}>
          <ul className="space-y-1">
            {checks.launch_requirements.map((r) => (
              <li key={r.what} className="flex items-start gap-2 text-xs">
                {r.done ? (
                  <CircleCheck
                    className="mt-0.5 size-3.5 shrink-0 text-primary"
                    aria-label="Done"
                  />
                ) : (
                  <CircleDashed
                    className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                    aria-label="Not done"
                  />
                )}
                <span>
                  <span className="font-medium">{r.what}.</span>{' '}
                  <span className="text-muted-foreground">{r.why}</span>
                </span>
              </li>
            ))}
          </ul>
        </Section>
      </div>

      <Section title={`Ad groups (${plan.ad_groups.length})`}>
        <ul className="space-y-3">
          {plan.ad_groups.map((group) => (
            <li key={group.name} className="space-y-2 rounded-lg border p-3">
              <p className="text-sm font-medium">
                {group.name}{' '}
                <span className="font-normal text-muted-foreground">· {group.theme}</span>
              </p>
              <Keywords list={group.keywords} />
              {group.negative_keywords.length > 0 ? (
                <div className="space-y-1">
                  <p className="text-xs text-muted-foreground">Not for:</p>
                  <Keywords list={group.negative_keywords} />
                </div>
              ) : null}
              {group.ad ? (
                <div className="rounded-md bg-muted/40 p-2 text-sm">
                  <p className="font-medium text-primary">
                    {group.ad.headlines.slice(0, 3).join(' | ')}
                  </p>
                  <p className="text-xs text-muted-foreground">{group.ad.descriptions[0]}</p>
                  <details className="mt-1 text-xs">
                    <summary className="cursor-pointer text-muted-foreground">
                      All {group.ad.headlines.length} headlines and {group.ad.descriptions.length}{' '}
                      descriptions
                    </summary>
                    <ul className="mt-1 list-disc pl-5">
                      {[...group.ad.headlines, ...group.ad.descriptions].map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </details>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  No ad: the one written did not pass AdNest’s checks.
                </p>
              )}
            </li>
          ))}
        </ul>
      </Section>

      {plan.negative_keywords.length > 0 ? (
        <Section title="Searches the whole campaign avoids">
          <Keywords list={plan.negative_keywords} />
        </Section>
      ) : null}

      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">
          Confidence, risk, assumptions and checks
        </summary>
        <div className="mt-2 space-y-2 text-xs text-muted-foreground">
          <p>
            Confidence is {checks.confidence}: {checks.confidence_reasons.join('; ')}.
          </p>
          <p>
            Risk is {checks.risk_level}: {checks.risk_reasons.join('; ')}.
          </p>
          {checks.missing_information.length > 0 ? (
            <p>
              Missing business answers: {checks.missing_information.map((m) => m.why).join(' ')}
            </p>
          ) : null}
          {checks.assumptions.length > 0 ? (
            <ul className="list-disc pl-5">
              {checks.assumptions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          ) : null}
          {checks.dropped.length > 0 ? (
            <div>
              <p>Removed by AdNest’s checks:</p>
              <ul className="list-disc pl-5">
                {checks.dropped.map((d, i) => (
                  <li key={`${d}-${i}`}>{d}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </details>
    </div>
  );
}

/**
 * A created campaign: whether it can be launched (switched on in Google Ads), and the button
 * that asks for it. Launching is a request like any other change, approved by an owner; the
 * API refuses it until conversion tracking records results.
 */
export function LaunchSection({ plan }: { plan: CampaignPlan }) {
  const createApproval = useCreateApproval();
  const launch = plan.launch;
  if (launch?.gone) {
    return <p className="text-sm">This campaign is no longer in Google Ads.</p>;
  }
  if (!launch || launch.campaign_id === null) {
    return (
      <p className="text-sm">
        Created in Google Ads, paused: it spends nothing until it is launched. Its figures show here
        after the next sync, and it can be launched then.
      </p>
    );
  }
  if (launch.campaign_status === 'enabled') {
    return <p className="text-sm">Launched: the campaign is running in Google Ads.</p>;
  }
  if (launch.waiting_approval_id) {
    return (
      <p className="text-sm">
        Launching is waiting for an owner’s approval, under “Awaiting approval” on this page. It
        keeps spending nothing until then.
      </p>
    );
  }
  const campaignId = launch.campaign_id;
  return (
    <div className="space-y-2 text-sm">
      <p>Created in Google Ads, paused: it spends nothing until it is launched.</p>
      {launch.blocked_because ? (
        <p>
          <strong>Not ready to launch:</strong> {launch.blocked_because}.
        </p>
      ) : (
        <Button
          variant="approve"
          size="sm"
          disabled={createApproval.isPending}
          onClick={() =>
            createApproval.mutate(
              {
                kind: 'campaign.set_status',
                campaign_id: campaignId,
                status: 'enabled',
                note: 'Launch the campaign AdNest created from this plan.',
              },
              {
                onSuccess: () =>
                  toast.success('Sent for approval: approve it under “Awaiting approval”'),
                onError: (error) => toast.error(errorMessage(error)),
              },
            )
          }
        >
          {createApproval.isPending ? 'Sending…' : 'Launch campaign'}
        </Button>
      )}
    </div>
  );
}
