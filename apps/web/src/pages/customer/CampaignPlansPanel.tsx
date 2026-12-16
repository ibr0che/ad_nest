import { useId, useState } from 'react';
import { NotAvailableNote } from '@/components/NotAvailableNote';
import {
  conversionTrackingOn,
  type CampaignPlan,
  type PlanBiddingStrategy,
  type PlanEvidence,
  type PlanFigure,
  type PlanForecast,
  type PlanTopic,
} from '@adnest/shared';
import { GOAL_LABELS } from '@/components/BusinessProfileCard';
import { ChevronDownIcon, ChevronUpIcon, CircleCheck, CircleDashed } from '@/components/icons';
import { toast } from 'sonner';
import { DiscardPlanButton } from '@/components/DiscardPlanButton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useCreateApproval, useProposeCampaignPlan, usePlanAllows } from '@/hooks/queries';
import { errorMessage, formatDate, formatDateTime } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { planSize, planStanding } from '@/lib/planGroups';
import { PlanEditor } from './PlanEditor';

/*
 * A planned campaign's row, details and launch controls, shown on the Campaigns page. New
 * campaigns are planned from the page's "Plan campaign" action, which calls the campaign planner.
 */

const BIDDING_LABELS: Record<PlanBiddingStrategy, string> = {
  maximize_clicks: 'Maximize clicks',
  maximize_conversions: 'Maximize conversions',
  target_cpa: 'Target cost per conversion',
  target_impression_share: 'Target impression share',
};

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
 * (bidding, keywords, the ads, AdNest's checks) opens with "View Flight Plan".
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
            <NotAvailableNote compact>
              Create the plan in Google Ads, paused, after your approval.
            </NotAvailableNote>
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
          {open ? 'Hide Flight Plan' : 'View Flight Plan'}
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
      <article aria-labelledby={titleId} className="space-y-3 rounded-xl border bg-card p-5">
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

const KIND_LABEL: Record<NonNullable<PlanFigure['kind']>, string> = {
  reported: 'Reported',
  derived: 'Worked out by AdNest',
  estimated: 'Estimate',
};

const SOURCE_LABEL: Record<PlanEvidence['source'], string> = {
  account_brain: 'Your account',
  niche_intelligence: 'Niche Intelligence',
  opportunity: 'Opportunity Radar',
  account_history: 'Your Google Ads searches',
};

const STATUS_LABEL: Record<CampaignPlan['status'], string> = {
  draft: 'Draft: not sent for approval yet',
  proposed: 'Waiting for an owner’s approval',
  created: 'Created in Google Ads, paused',
  discarded: 'Discarded',
};

/** Evidence items, each with where it came from and when it was checked. */
function EvidenceList({ items }: { items: PlanEvidence[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="space-y-1">
      {items.map((e) => (
        <li key={e.id} className="text-xs">
          <span className="font-medium">{e.label}:</span>{' '}
          <span className="text-muted-foreground">{e.detail}</span>{' '}
          <span className="text-muted-foreground">
            ({SOURCE_LABEL[e.source]}
            {e.kind === 'estimated' ? ', AdNest’s reading' : ''}
            {e.checked_at ? `, ${formatDate(e.checked_at)}` : ''}
            {e.url ? (
              <>
                {', '}
                <a
                  href={e.url}
                  target="_blank"
                  rel="noreferrer"
                  className="underline"
                  aria-label={`Source for ${e.label} (opens in a new tab)`}
                >
                  source
                </a>
              </>
            ) : null}
            )
          </span>
        </li>
      ))}
    </ul>
  );
}

/** One forecast figure: its value or "Unknown", what kind of figure it is, and why. */
function Figure({
  label,
  figure,
  show,
}: {
  label: string;
  figure: PlanFigure;
  show: (v: number) => string;
}) {
  return (
    <div className="space-y-0.5 rounded-lg border p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium">
        <span>{figure.value === null ? 'Unknown' : show(figure.value)}</span>
        {figure.kind ? (
          <Badge variant="outline" className="ml-2 font-normal">
            {KIND_LABEL[figure.kind]}
          </Badge>
        ) : null}
      </dd>
      <dd className="text-xs text-muted-foreground">{figure.note}</dd>
    </div>
  );
}

function Forecast({ forecast, currency }: { forecast: PlanForecast; currency: string }) {
  const money = (v: number) => formatMoney(v, currency);
  const count = (v: number) => v.toLocaleString();
  const share = (v: number) => `${(v * 100).toFixed(1)}%`;
  return (
    <Section title="Forecast">
      <p className="text-xs text-muted-foreground">
        From your account’s own searches over the last {forecast.history_days} days:{' '}
        {forecast.keywords_with_history} of {forecast.keywords_total} keywords match searches people
        really typed. {forecast.google_forecast.why}
      </p>
      <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <Figure label="Clicks a day" figure={forecast.clicks_per_day} show={count} />
        <Figure label="Conversions a day" figure={forecast.conversions_per_day} show={count} />
        <Figure
          label="Cost per conversion"
          figure={forecast.cost_per_conversion_micros}
          show={money}
        />
        <Figure label="Cost per click" figure={forecast.cost_per_click_micros} show={money} />
        <Figure label="Conversion rate" figure={forecast.conversion_rate} show={share} />
        <Figure
          label="Most it can spend in a month"
          figure={forecast.max_month_spend_micros}
          show={money}
        />
        <Figure label="Matching clicks (30 days)" figure={forecast.matched_clicks} show={count} />
        <Figure label="Their cost (30 days)" figure={forecast.matched_cost_micros} show={money} />
        <Figure
          label="Their conversions (30 days)"
          figure={forecast.matched_conversions}
          show={count}
        />
      </dl>
    </Section>
  );
}

/**
 * The whole Flight Plan, read like a media plan: the goal and outcome, each strategy choice
 * with why and the evidence behind it, keyword themes, the ad groups and their ads, the market
 * research, the forecast, risks and confidence, and the launch checklist.
 */
export function PlanDetails({ plan: record }: { plan: CampaignPlan }) {
  const { plan, checks } = record;
  const ready = checks.launch_requirements.filter((r) => r.done).length;
  const evidence = plan.evidence ?? [];
  const about = (topic: PlanTopic) => evidence.filter((e) => e.supports.includes(topic));
  const market = evidence.filter(
    (e) => e.source === 'niche_intelligence' || e.source === 'opportunity',
  );
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const strategy: Array<{
    choice: string;
    value: React.ReactNode;
    why: string;
    topic: PlanTopic | null;
  }> = [
    {
      choice: 'Campaign type',
      value: 'Search',
      why: `Google Search only: no search partners, no Display Network. In ${plan.languages.join(', ')}.`,
      topic: null,
    },
    {
      choice: 'Budget',
      value:
        plan.daily_budget_micros === null
          ? 'Not set'
          : `${formatMoney(plan.daily_budget_micros, plan.currency)} a day`,
      why: plan.budget_why,
      topic: 'budget',
    },
    {
      choice: 'Bidding',
      value: `${BIDDING_LABELS[plan.bidding.strategy]}${
        plan.bidding.target_cpa_micros !== null
          ? `: ${formatMoney(plan.bidding.target_cpa_micros, plan.currency)}`
          : ''
      }${
        plan.bidding.cpc_bid_ceiling_micros != null
          ? `, at most ${formatMoney(plan.bidding.cpc_bid_ceiling_micros, plan.currency)} a click`
          : ''
      }`,
      why: plan.bidding.why,
      topic: 'bidding',
    },
    {
      choice: 'Conversion tracking',
      value: conversionTrackingOn(plan)
        ? 'Enabled'
        : `No conversion tracking · ${plan.objective === 'awareness' ? 'Awareness' : 'Traffic'}`,
      why: conversionTrackingOn(plan)
        ? 'Judged by sales or leads.'
        : 'Judged by impressions, clicks, click rate, cost per click and spend.',
      topic: 'tracking',
    },
    {
      choice: 'Location',
      value: plan.locations.length > 0 ? plan.locations.join(', ') : 'No locations yet',
      why: 'Where your business profile says you serve.',
      topic: 'location',
    },
    {
      choice: 'Landing page',
      value: <span className="break-all">{plan.final_url ?? 'No page yet'}</span>,
      why: 'A page of your own business: never one the AI chose.',
      topic: 'landing_page',
    },
  ];

  return (
    <div className="space-y-6">
      <p className="text-xs text-muted-foreground">
        “{record.brief}” · {formatDateTime(record.created_at)} · written by {record.model}
        {record.created_by === null ? ' · started by Autopilot' : ''}
        {record.edited_at ? ` · changed by an owner ${formatDateTime(record.edited_at)}` : ''}
      </p>

      <div className="grid gap-4 md:grid-cols-3">
        <Section title="Goal">
          <p className="text-sm">
            {plan.goal ? GOAL_LABELS[plan.goal] : 'Not set in your business profile'}
          </p>
        </Section>
        <Section title="Business outcome">
          <p className="text-sm">{plan.business_outcome ?? 'Not written for this plan.'}</p>
        </Section>
        <Section title="Approval">
          <p className="text-sm">{STATUS_LABEL[record.status]}</p>
        </Section>
      </div>
      <p className="text-sm">{plan.summary}</p>
      {!plan.evidence && !plan.forecast ? (
        <p className="text-xs text-muted-foreground">
          No evidence recorded for this plan: it was written before Flight Plans.
        </p>
      ) : null}

      <Section title="Strategy">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Choice</TableHead>
              <TableHead>Plan</TableHead>
              <TableHead>Why, and the evidence</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {strategy.map((row) => (
              <TableRow key={row.choice}>
                <TableCell className="align-top font-medium">{row.choice}</TableCell>
                <TableCell className="align-top">
                  <p className="text-sm font-medium">{row.value}</p>
                </TableCell>
                <TableCell className="space-y-1 align-top whitespace-normal">
                  <p className="text-xs text-muted-foreground">{row.why}</p>
                  {row.topic ? <EvidenceList items={about(row.topic)} /> : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>

      {plan.keyword_themes?.length ? (
        <Section title="Keyword themes">
          <ul className="space-y-2">
            {plan.keyword_themes.map((t, i) => (
              <li key={`${t.theme}-${i}`} className="space-y-1 rounded-lg border p-3">
                <p className="text-sm font-medium">
                  {t.theme}{' '}
                  <span className="font-normal text-muted-foreground">
                    · {t.ad_groups.join(', ')}
                  </span>
                </p>
                {t.why ? <p className="text-xs text-muted-foreground">{t.why}</p> : null}
                <EvidenceList
                  items={t.evidence_ids
                    .map((id) => byId.get(id))
                    .filter((e): e is PlanEvidence => !!e)}
                />
              </li>
            ))}
          </ul>
          <EvidenceList items={about('keywords').filter((e) => e.source === 'account_history')} />
        </Section>
      ) : null}

      <Section title={`Ad groups and messaging (${plan.ad_groups.length})`}>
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
                  <p className="font-medium text-brand">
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
        <EvidenceList items={about('messaging')} />
      </Section>

      {plan.negative_keywords.length > 0 || plan.negative_strategy ? (
        <Section title="Searches the whole campaign avoids">
          {plan.negative_strategy ? (
            <p className="text-xs text-muted-foreground">{plan.negative_strategy}</p>
          ) : null}
          <Keywords list={plan.negative_keywords} />
          <EvidenceList items={about('negatives')} />
        </Section>
      ) : null}

      {plan.research_summary || market.length > 0 ? (
        <Section title="Research and market evidence">
          {plan.research_summary ? <p className="text-sm">{plan.research_summary}</p> : null}
          <EvidenceList items={market} />
        </Section>
      ) : null}

      {plan.forecast ? <Forecast forecast={plan.forecast} currency={plan.currency} /> : null}

      <div className="grid gap-4 md:grid-cols-2">
        <Section title={`Risk: ${checks.risk_level}`}>
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
            {checks.risk_reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <EvidenceList items={about('risk')} />
        </Section>
        <Section title={`Confidence: ${checks.confidence}`}>
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
            {checks.confidence_reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </Section>
      </div>

      <Section title={`Ready to launch: ${ready} of ${checks.launch_requirements.length}`}>
        <ul className="space-y-1">
          {checks.launch_requirements.map((r) => (
            <li key={r.what} className="flex items-start gap-2 text-xs">
              {r.done ? (
                <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-primary" aria-label="Done" />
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

      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">
          Assumptions and AdNest’s checks
        </summary>
        <div className="mt-2 space-y-2 text-xs text-muted-foreground">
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
