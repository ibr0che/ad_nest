import type { Pulse, PulseLine } from '@adnest/shared';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import {
  ActivityIcon,
  ArrowRightIcon,
  CircleCheck,
  CircleDashed,
  TrendingUp,
  TriangleAlert,
} from '@/components/icons';
import { DataState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useCampaignPlans, usePulse } from '@/hooks/queries';
import { describeApproval } from '@/lib/approvals';
import { formatDate } from '@/lib/format';

export const REVIEW_PATH: Record<NonNullable<PulseLine['review']>, string> = {
  campaigns: '/app/campaigns',
  products: '/app/campaigns',
  ideas: '/app/campaigns',
  approvals: '/app/campaigns?view=waiting',
  connections: '/settings/connections',
  settings: '/settings',
};

const VERDICT: Record<Pulse['doing']['verdict'], string> = {
  better: 'Going well',
  steady: 'Steady',
  worse: 'Slipping',
  unknown: 'Not enough to say',
};

function ToneIcon({ tone }: { tone: PulseLine['tone'] }) {
  if (tone === 'good') return <TrendingUp className="size-4 shrink-0" aria-hidden />;
  if (tone === 'warning') return <TriangleAlert className="size-4 shrink-0" aria-hidden />;
  return <CircleDashed className="size-4 shrink-0" aria-hidden />;
}

/** A short list of Pulse lines, each linking to where it can be dealt with. */
function Lines({ lines, none }: { lines: PulseLine[]; none: string }) {
  if (lines.length === 0) return <p className="text-sm text-muted-foreground">{none}</p>;
  return (
    <ul className="space-y-2">
      {lines.map((line, index) => (
        <li key={`${line.title}-${index}`} className="flex gap-2 text-sm">
          <ToneIcon tone={line.tone} />
          <span className="min-w-0">
            {line.review ? (
              <Link to={REVIEW_PATH[line.review]} className="font-medium hover:underline">
                {line.title}
              </Link>
            ) : (
              <span className="font-medium">{line.title}</span>
            )}
            {line.detail ? (
              <span className="block text-xs text-muted-foreground">{line.detail}</span>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Question({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** The Pulse: six plain answers about the account, worked out by the API. */
export function PulseCard() {
  const pulse = usePulse();
  return (
    <Card className="p-5">
      <CardHeader className="px-0 pt-0">
        <CardTitle className="flex items-center gap-2">
          <ActivityIcon aria-hidden />
          AdNest Pulse
        </CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        <DataState query={pulse} loadingRows={4}>
          {(data) => (
            <div className="space-y-5">
              <Question title="How are my ads doing?">
                <p className="text-base">
                  <Badge variant="secondary" className="mr-2 align-middle">
                    {VERDICT[data.doing.verdict]}
                  </Badge>
                  {data.doing.headline}
                </p>
                {data.includes_samples ? (
                  <p className="text-xs text-muted-foreground">
                    Includes made-up figures for the sample campaigns.
                  </p>
                ) : null}
              </Question>
              <div className="grid gap-5 md:grid-cols-2">
                <Question title="What changed?">
                  <Lines lines={data.changed} none="No big moves since the week before." />
                </Question>
                <Question title="What worked?">
                  <Lines lines={data.worked} none="No sales or leads recorded last week." />
                </Question>
                <Question title="What needs attention?">
                  <Lines
                    lines={data.attention.map((item) => ({
                      tone: item.severity === 'urgent' ? 'warning' : 'neutral',
                      title: item.title,
                      detail: item.detail,
                      review: item.review,
                      campaign_id: item.campaign_id ?? null,
                    }))}
                    none="Nothing right now."
                  />
                </Question>
                <Question title="What is AdNest recommending?">
                  <Lines lines={data.recommending} none="Nothing to fix that AdNest can see." />
                </Question>
              </div>
              <Question title="What needs my approval?">
                <p className="text-sm">
                  {data.approvals_waiting === 0 ? (
                    'Nothing is waiting for you.'
                  ) : (
                    <Link to="/app/campaigns?view=waiting" className="font-medium hover:underline">
                      {data.approvals_waiting === 1
                        ? '1 change is waiting for your decision'
                        : `${data.approvals_waiting} changes are waiting for your decision`}
                    </Link>
                  )}
                </p>
              </Question>
            </div>
          )}
        </DataState>
      </CardContent>
    </Card>
  );
}

const PLAN_STATUS = { draft: 'Draft', proposed: 'Waiting for approval', created: 'Created' };

/** Campaign plans still in flight: written, sent for approval, or created and not discarded. */
export function FlightPlansCard() {
  const plans = useCampaignPlans();
  return (
    <Card className="p-5">
      <CardHeader className="px-0 pt-0">
        <CardTitle>Active Flight Plans</CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        <DataState query={plans} loadingRows={2}>
          {(data) => {
            const active = data.data.filter((p) => p.status !== 'discarded' && !p.launch?.gone);
            return active.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No campaign plans yet. Plan one from{' '}
                <Link to="/app/campaigns" className="font-medium text-foreground underline">
                  Campaigns
                </Link>
                .
              </p>
            ) : (
              <ul className="divide-y">
                {active.slice(0, 5).map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <Link to="/app/campaigns?view=waiting" className="truncate font-medium">
                      {p.plan.name}
                    </Link>
                    <Badge variant="secondary">
                      {p.status === 'created' && p.launch?.campaign_status === 'enabled'
                        ? 'Running'
                        : PLAN_STATUS[p.status as keyof typeof PLAN_STATUS]}
                    </Badge>
                  </li>
                ))}
              </ul>
            );
          }}
        </DataState>
      </CardContent>
    </Card>
  );
}

/** Running, paused and not showing, and whether Google Ads can see sales or leads. */
export function CampaignHealthCard() {
  const pulse = usePulse();
  return (
    <Card className="p-5">
      <CardHeader className="px-0 pt-0">
        <CardTitle>Campaign health</CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        <DataState query={pulse} loadingRows={2}>
          {({ campaigns, tracking }) => (
            <div className="space-y-3 text-sm">
              <dl className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['Running', campaigns.running],
                    ['Paused', campaigns.paused],
                    ['Not showing', campaigns.not_serving],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              <p className="flex gap-2">
                {tracking.status === 'working' ? (
                  <CircleCheck className="size-4 shrink-0" aria-hidden />
                ) : tracking.status === 'not_working' ? (
                  <TriangleAlert className="size-4 shrink-0" aria-hidden />
                ) : (
                  <CircleDashed className="size-4 shrink-0" aria-hidden />
                )}
                <span>
                  <span className="font-medium">Sales and lead tracking: </span>
                  {tracking.detail}
                </span>
              </p>
            </div>
          )}
        </DataState>
      </CardContent>
    </Card>
  );
}

/** Changes an owner or Autopilot approved lately, newest first. */
export function RecentActivityCard() {
  const pulse = usePulse();
  return (
    <Card className="p-5">
      <CardHeader className="px-0 pt-0">
        <CardTitle>Recent AdNest activity</CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        <DataState query={pulse} loadingRows={2}>
          {(data) =>
            data.recent_actions.length === 0 ? (
              <p className="text-sm text-muted-foreground">No changes approved yet.</p>
            ) : (
              <>
                <ul className="divide-y">
                  {data.recent_actions.map((r) => (
                    <li key={r.id} className="py-2 text-sm">
                      <p className="font-medium">{describeApproval(r)}</p>
                      <p className="text-xs text-muted-foreground">
                        {r.campaign_name}
                        {r.decided_at ? ` · ${formatDate(r.decided_at)}` : ''}
                        {r.decided_mode === 'autopilot' ? ' · by Autopilot' : ''}
                      </p>
                    </li>
                  ))}
                </ul>
                <Link
                  to="/app/activity"
                  className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground underline hover:text-foreground"
                >
                  All activity
                  <ArrowRightIcon className="size-3.5" aria-hidden />
                </Link>
              </>
            )
          }
        </DataState>
      </CardContent>
    </Card>
  );
}
