import { useState } from 'react';
import { UsageNote } from '@/components/UsageNote';
import { UpgradePrompt } from '@/components/UpgradePrompt';
import type { CampaignPlan, PlanBiddingStrategy } from '@adnest/shared';
import { CircleCheck, CircleDashed, ClipboardList } from '@/components/icons';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { useCurrentUser } from '@/auth/AuthContext';
import { DataState } from '@/components/states';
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
import { PlanEditor } from './PlanEditor';

const SELECT =
  'h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const BIDDING_LABELS: Record<PlanBiddingStrategy, string> = {
  maximize_clicks: 'Maximize clicks',
  maximize_conversions: 'Maximize conversions',
  target_cpa: 'Target cost per conversion',
};

/**
 * Campaign plans: a proposed Search campaign AdNest builds from the owner's words, with the
 * budget, bidding and targeting decided by code and every line checked. Review only: nothing
 * is created in Google Ads from here.
 */
export function CampaignPlansPanel() {
  const { user } = useCurrentUser();
  const isOwner = user.org_role === 'owner';
  const plans = useCampaignPlans();
  return (
    <div className="space-y-4">
      {isOwner ? <WritePlan /> : null}
      <DataState
        query={plans}
        loadingRows={2}
        isEmpty={(list) => list.data.length === 0}
        empty={{
          title: 'No campaign plans yet',
          description: isOwner
            ? 'Describe the campaign you want above and AdNest builds a plan for you to review.'
            : 'An owner can ask AdNest to build a campaign plan.',
        }}
      >
        {(list) => (
          <ul className="space-y-4">
            {list.data.map((plan) => (
              <PlanCard key={plan.id} plan={plan} canDiscard={isOwner} />
            ))}
          </ul>
        )}
      </DataState>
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
              ? 'Campaign plan written and sent for approval: approve it on the Approvals page'
              : 'Campaign plan ready to review',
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

function PlanCard({ plan: record, canDiscard }: { plan: CampaignPlan; canDiscard: boolean }) {
  const canCreateInGoogle = usePlanAllows('CAMPAIGN_CREATION', 'GOOGLE_ADS_WRITE');
  const [editing, setEditing] = useState(false);
  const propose = useProposeCampaignPlan();
  const { plan, checks } = record;
  const ready = checks.launch_requirements.filter((r) => r.done).length;
  return (
    <li>
      <Card className="p-5">
        <CardHeader className="px-0 pt-0">
          <CardTitle className="flex flex-wrap items-center gap-2">
            {plan.name}
            <Badge variant="outline">Search</Badge>
            {record.status === 'proposed' ? <Badge>Waiting for approval</Badge> : null}
            {record.status === 'created' ? (
              <Badge>
                {record.launch?.campaign_status === 'enabled'
                  ? 'Launched in Google Ads'
                  : 'Created in Google Ads, paused'}
              </Badge>
            ) : null}
            <Badge variant="outline">Confidence: {checks.confidence}</Badge>
            <Badge variant="outline">Risk: {checks.risk_level}</Badge>
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            “{record.brief}” · {formatDateTime(record.created_at)} · written by {record.model}
            {record.created_by === null ? ' · started by Autopilot' : ''}
            {record.edited_at ? ` · changed by an owner ${formatDateTime(record.edited_at)}` : ''}
          </p>
        </CardHeader>
        {editing ? (
          <CardContent className="px-0">
            <PlanEditor plan={record} onDone={() => setEditing(false)} />
          </CardContent>
        ) : (
          <CardContent className="space-y-5 px-0">
            {checks.warnings.length > 0 ? (
              <div className="rounded-lg border p-3 text-xs">
                <p className="font-medium">Worth checking before launch</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
                  {checks.warnings.map((warning, i) => (
                    <li key={`${warning}-${i}`}>{warning}</li>
                  ))}
                </ul>
              </div>
            ) : null}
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
                            All {group.ad.headlines.length} headlines and{' '}
                            {group.ad.descriptions.length} descriptions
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
                    Missing business answers:{' '}
                    {checks.missing_information.map((m) => m.why).join(' ')}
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

            {record.status === 'proposed' ? (
              <div className="space-y-2">
                <p className="text-sm">
                  Waiting for an owner's approval on the{' '}
                  <Link to="/app/approvals" className="underline">
                    Approvals
                  </Link>{' '}
                  page. Nothing has been created in Google Ads yet.
                </p>
                {canDiscard ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                      Edit plan
                    </Button>
                    <DiscardPlanButton plan={record} />
                    <p className="basis-full text-xs text-muted-foreground">
                      Saving a change takes the plan off the approval list until you send it again.
                    </p>
                  </div>
                ) : null}
              </div>
            ) : null}
            {record.status === 'created' ? <LaunchSection plan={record} /> : null}
            {canDiscard && record.status === 'draft' ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => setEditing(true)}>
                  Edit plan
                </Button>
                {canCreateInGoogle === false ? (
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
                          toast.success('Sent for approval: approve it on the Approvals page'),
                        onError: (error) => toast.error(errorMessage(error)),
                      })
                    }
                  >
                    {propose.isPending ? 'Checking with Google…' : 'Create in Google Ads (paused)'}
                  </Button>
                )}
                <DiscardPlanButton plan={record} />
              </div>
            ) : null}
          </CardContent>
        )}
      </Card>
    </li>
  );
}

/**
 * A created campaign: whether it can be launched (switched on in Google Ads), and the button
 * that asks for it. Launching is a request like any other change, approved by an owner; the
 * API refuses it until conversion tracking records results.
 */
function LaunchSection({ plan }: { plan: CampaignPlan }) {
  const createApproval = useCreateApproval();
  const launch = plan.launch;
  if (!launch || launch.campaign_id === null) {
    return (
      <p className="text-sm">
        Created in Google Ads, paused: it spends nothing until it is launched. It appears under
        Campaigns after the next sync, and can be launched from here then.
      </p>
    );
  }
  if (launch.campaign_status === 'enabled') {
    return (
      <p className="text-sm">
        Launched: the campaign is running in Google Ads. Pause it or change its budget from{' '}
        <Link to="/app/campaigns" className="underline">
          Campaigns
        </Link>
        .
      </p>
    );
  }
  if (launch.waiting_approval_id) {
    return (
      <p className="text-sm">
        Launching is waiting for an owner's approval on the{' '}
        <Link to="/app/approvals" className="underline">
          Approvals
        </Link>{' '}
        page. It keeps spending nothing until then.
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
                  toast.success('Sent for approval: approve it on the Approvals page'),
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
