import type { Opportunity } from '@adnest/shared';
import { useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { ArrowRightIcon, SearchCheckIcon } from '@/components/icons';
import { REVIEW_PATH } from '@/components/PulseCards';
import { DataState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useOpportunities } from '@/hooks/queries';
import { describeApproval } from '@/lib/approvals';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';

type Type = Opportunity['type'];
type Level = Opportunity['impact_level'];

const TYPE_LABEL: Record<Type, string> = {
  wasted_spend: 'Wasted spend',
  scaling_opportunity: 'Room to grow',
  search_term_waste: 'Wasted searches',
  keyword_opportunity: 'Keyword idea',
  tracking_problem: 'Tracking problem',
  budget_constraint: 'Budget limit',
  performance_decline: 'Slipping results',
  business_goal_mismatch: 'Off your goals',
  landing_page_issue: 'Landing page',
  competitor_opportunity: 'Competitor searches',
};
const SOURCE_LABEL: Record<Opportunity['source'], string> = {
  audit: 'AdNest audit',
  attention: 'Needs attention',
  google_recommendation: 'Google recommendation',
  search_terms: 'Search terms',
};
const LEVEL_LABEL: Record<Level, string> = { high: 'High', medium: 'Medium', low: 'Low' };
const URGENCY_LABEL: Record<Opportunity['urgency'], string> = {
  now: 'Now',
  soon: 'Soon',
  later: 'Later',
};

/** The radar's four quarters, clockwise from the top right. */
const QUARTERS = [
  { name: 'Waste', color: 'var(--destructive-solid)', x: 236, y: 14, anchor: 'end' },
  { name: 'Growth', color: 'var(--success-solid)', x: 236, y: 234, anchor: 'end' },
  { name: 'Delivery', color: 'var(--warning)', x: 4, y: 234, anchor: 'start' },
  { name: 'Measurement', color: 'var(--series-1)', x: 4, y: 14, anchor: 'start' },
] as const;
const QUARTER_OF: Record<Type, number> = {
  wasted_spend: 0,
  search_term_waste: 0,
  scaling_opportunity: 1,
  keyword_opportunity: 1,
  competitor_opportunity: 1,
  budget_constraint: 2,
  performance_decline: 2,
  tracking_problem: 3,
  business_goal_mismatch: 3,
  landing_page_issue: 3,
};
const C = 120;
/** Ring edges, and where blips of each urgency sit: the nearer the centre, the sooner. */
const RINGS = [40, 76, 110];
const BAND: Record<Opportunity['urgency'], number> = { now: 22, soon: 58, later: 93 };
const SIZE: Record<Level, number> = { high: 8, medium: 6, low: 4.5 };

type Blip = { o: Opportunity; x: number; y: number; color: string };

/** Each opportunity's place: quarter by type, ring by urgency, spread evenly inside. */
function place(list: Opportunity[]): Blip[] {
  const groups = new Map<string, Opportunity[]>();
  for (const o of list) {
    const key = `${QUARTER_OF[o.type]}|${o.urgency}`;
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }
  return [...groups.values()].flatMap((group) =>
    group.map((o, k) => {
      const quarter = QUARTER_OF[o.type];
      // Degrees clockwise from twelve o'clock; SVG's zero is three o'clock.
      const deg = quarter * 90 + (90 * (k + 1)) / (group.length + 1) - 90;
      const r = BAND[o.urgency] + (group.length > 3 ? (k % 2 ? 7 : -7) : 0);
      const rad = (deg * Math.PI) / 180;
      return {
        o,
        x: C + r * Math.cos(rad),
        y: C + r * Math.sin(rad),
        color: QUARTERS[quarter]!.color,
      };
    }),
  );
}

function RadarScope({
  list,
  selected,
  onSelect,
}: {
  list: Opportunity[];
  selected: string | null;
  onSelect: (o: Opportunity) => void;
}) {
  const press = (o: Opportunity) => (event: KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(o);
    }
  };
  return (
    <svg
      viewBox="0 0 240 240"
      className="mx-auto w-full max-w-64 shrink-0 text-muted-foreground"
      role="group"
      aria-label={`Opportunity Radar: ${list.length} found`}
    >
      {RINGS.map((r) => (
        <circle
          key={r}
          cx={C}
          cy={C}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.25}
        />
      ))}
      <path
        d={`M${C} ${C - RINGS[2]!}V${C + RINGS[2]!}M${C - RINGS[2]!} ${C}H${C + RINGS[2]!}`}
        stroke="currentColor"
        strokeOpacity={0.2}
      />
      {/* The sweep is decoration; it stops for people who ask for less motion. */}
      <path
        d={`M${C} ${C}L${C} ${C - RINGS[2]!}A${RINGS[2]!} ${RINGS[2]!} 0 0 1 ${C + RINGS[2]! * Math.sin(Math.PI / 5)} ${C - RINGS[2]! * Math.cos(Math.PI / 5)}Z`}
        fill="var(--series-1)"
        fillOpacity={0.12}
        className="motion-safe:animate-[spin_8s_linear_infinite] motion-reduce:hidden"
        style={{ transformOrigin: `${C}px ${C}px` }}
        aria-hidden
      />
      {(['now', 'soon', 'later'] as const).map((u, i) => (
        <text key={u} x={C + 3} y={C - RINGS[i]! + 9} fontSize="7" fill="currentColor" aria-hidden>
          {URGENCY_LABEL[u]}
        </text>
      ))}
      {QUARTERS.map((q) => (
        <text
          key={q.name}
          x={q.x}
          y={q.y}
          textAnchor={q.anchor}
          fontSize="9"
          fontWeight="600"
          fill={q.color}
          aria-hidden
        >
          {q.name}
        </text>
      ))}
      {place(list).map(({ o, x, y, color }) => {
        const size = SIZE[o.impact_level];
        return (
          <g
            key={o.id}
            role="button"
            tabIndex={0}
            aria-label={`${TYPE_LABEL[o.type]}: ${o.title}`}
            onClick={() => onSelect(o)}
            onKeyDown={press(o)}
            className="cursor-pointer outline-none [&:focus-visible>circle:first-of-type]:stroke-foreground"
          >
            <title>{o.title}</title>
            {/* A larger, invisible target so small blips are easy to hit. */}
            <circle cx={x} cy={y} r={Math.max(size + 4, 10)} fill="transparent" strokeWidth={1.5} />
            {o.proposals.length > 0 ? (
              <circle cx={x} cy={y} r={size + 3} fill="none" stroke={color} strokeWidth={1} />
            ) : null}
            <circle
              cx={x}
              cy={y}
              r={size}
              fill={o.confidence === 'low' ? 'var(--card)' : color}
              fillOpacity={o.confidence === 'medium' ? 0.55 : 1}
              stroke={color}
              strokeWidth={1.5}
              strokeDasharray={o.confidence === 'low' ? '2 2' : undefined}
              className={cn(selected === o.id && 'stroke-foreground')}
            />
          </g>
        );
      })}
    </svg>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-semibold tabular-nums">{value}</p>
    </div>
  );
}

/** One opportunity in full: what it means, its numbers, why, what to do, and where it stands. */
function OpportunityDetail({ o }: { o: Opportunity }) {
  return (
    <div className="space-y-5 px-4 pb-6 text-sm">
      <p className="text-base font-medium">{o.business_impact}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat
          label="Money (30 days)"
          value={
            o.amount_micros !== null && o.currency ? formatMoney(o.amount_micros, o.currency) : '—'
          }
        />
        <Stat label="Impact" value={LEVEL_LABEL[o.impact_level]} />
        <Stat label="Confidence" value={LEVEL_LABEL[o.confidence]} />
        <Stat label="Urgency" value={URGENCY_LABEL[o.urgency]} />
      </div>
      <section className="space-y-1">
        <h3 className="font-semibold">Why AdNest found it</h3>
        <p className="text-muted-foreground">{o.explanation}</p>
      </section>
      {o.evidence.length > 0 ? (
        <section className="space-y-1">
          <h3 className="font-semibold">Evidence</h3>
          <dl className="divide-y rounded-lg border">
            {o.evidence.map((e, i) => (
              <div key={`${e.label}-${i}`} className="flex justify-between gap-4 px-3 py-2">
                <dt className="min-w-0 break-words text-muted-foreground">{e.label}</dt>
                <dd className="text-right font-medium tabular-nums">{e.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
      <section className="space-y-2">
        <h3 className="font-semibold">Recommended next step</h3>
        <p>{o.recommended_action}</p>
        <Button asChild variant="outline" size="sm">
          <Link to={REVIEW_PATH[o.review]}>
            Go there
            <ArrowRightIcon className="size-3.5" aria-hidden />
          </Link>
        </Button>
      </section>
      <section className="space-y-2 rounded-lg bg-muted/50 p-3">
        <h3 className="font-semibold">Approval</h3>
        {!o.requires_approval ? (
          <p className="text-muted-foreground">
            This is done in Google Ads or your settings, not through AdNest’s approvals. AdNest
            changes nothing here.
          </p>
        ) : o.proposals.length === 0 ? (
          <p className="text-muted-foreground">
            Not proposed yet. Nothing changes in Google Ads until a change is proposed and an owner
            approves it.
          </p>
        ) : (
          <>
            <p>Waiting for an owner’s approval:</p>
            <ul className="list-disc pl-5">
              {o.proposals.map((p) => (
                <li key={p.id}>{describeApproval(p)}</li>
              ))}
            </ul>
            <Button asChild variant="outline" size="sm">
              <Link to="/app/campaigns?view=waiting">Open approvals</Link>
            </Button>
          </>
        )}
      </section>
    </div>
  );
}

/** Shown on the radar's side: the few most worth acting on, the rest are blips. */
const LISTED = 3;

/**
 * Opportunity Radar: what AdNest's checks found, on a scope rather than in a table. Quarter
 * is the kind, ring is how soon, size is impact, a hollow blip is less certain, an outer ring
 * means a change is already waiting. Opening one shows it in full; nothing here changes
 * anything.
 */
export function OpportunityRadarCard() {
  const query = useOpportunities();
  const [open, setOpen] = useState<Opportunity | null>(null);
  return (
    <Card className="p-5">
      <CardHeader className="px-0 pt-0">
        <CardTitle className="flex items-center gap-2">
          <SearchCheckIcon aria-hidden />
          Opportunity Radar
          {query.data && query.data.opportunities.length > 0 ? (
            <Badge variant="secondary">{query.data.opportunities.length}</Badge>
          ) : null}
        </CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        <DataState query={query} loadingRows={3}>
          {(data) =>
            !data.has_google_ads ? (
              <p className="text-sm text-muted-foreground">
                Connect Google Ads and AdNest will look for chances to save and grow here.
              </p>
            ) : data.opportunities.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nothing spotted right now. AdNest looks again after every sync.
              </p>
            ) : (
              <div className="flex flex-col gap-4">
                <RadarScope
                  list={data.opportunities}
                  selected={open?.id ?? null}
                  onSelect={setOpen}
                />
                <div className="space-y-2">
                  {data.opportunities.slice(0, LISTED).map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => setOpen(o)}
                      className="w-full rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <span className="flex items-center gap-2 text-xs text-muted-foreground">
                        {TYPE_LABEL[o.type]}
                        <span aria-hidden>·</span>
                        {URGENCY_LABEL[o.urgency]}
                        {o.proposals.length > 0 ? (
                          <Badge variant="outline" className="ml-auto">
                            Proposed
                          </Badge>
                        ) : null}
                      </span>
                      <span className="mt-0.5 block font-medium">{o.title}</span>
                    </button>
                  ))}
                  {data.opportunities.length > LISTED ? (
                    <p className="text-xs text-muted-foreground">
                      {data.opportunities.length - LISTED} more on the radar. Select a blip to open
                      it.
                    </p>
                  ) : null}
                  {data.data_note ? (
                    <p className="text-xs text-muted-foreground">{data.data_note}</p>
                  ) : null}
                </div>
              </div>
            )
          }
        </DataState>
      </CardContent>
      <Sheet open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
        <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
          {open ? (
            <>
              <SheetHeader>
                <SheetTitle>{open.title}</SheetTitle>
                <SheetDescription>
                  {TYPE_LABEL[open.type]} · found by {SOURCE_LABEL[open.source]}
                </SheetDescription>
              </SheetHeader>
              <OpportunityDetail o={open} />
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </Card>
  );
}
