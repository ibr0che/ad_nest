import type { CompetitiveOpportunity, MapFigure, ValueKind } from '@adnest/shared';
import { useMemo, useState, type KeyboardEvent } from 'react';
import { ChartLegend } from '@/components/charts';
import { ActivityIcon, ExternalLinkIcon } from '@/components/icons';
import { DataState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useCompetitiveMap } from '@/hooks/queries';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';

type Node = CompetitiveOpportunity;

const ALL = '__all';
const KIND_LABEL: Record<ValueKind, string> = {
  reported: 'Reported',
  derived: 'Derived',
  estimated: 'Estimated',
};
const NODE_LABEL: Record<Node['kind'], string> = { keyword: 'Keyword', search_term: 'Search' };
const NODE_COLOR: Record<Node['kind'], string> = {
  keyword: 'var(--series-1)',
  search_term: 'var(--series-2)',
};
const LEVEL_LABEL = { high: 'High', medium: 'Medium', low: 'Low' } as const;

/** The plot area inside the SVG; axes sit in the margins. */
const W = 400;
const H = 260;
const PAD = { left: 44, right: 12, top: 12, bottom: 32 };
const plotW = W - PAD.left - PAD.right;
const plotH = H - PAD.top - PAD.bottom;

const pct = (share: number) => `${Math.round(share * 100)}%`;

function KindBadge({ kind }: { kind: ValueKind | null }) {
  return kind ? (
    <Badge variant="outline" className="font-label">
      {KIND_LABEL[kind]}
    </Badge>
  ) : (
    <Badge variant="secondary">Unknown</Badge>
  );
}

function MapPlot({
  nodes,
  currency,
  selected,
  onSelect,
}: {
  nodes: Node[];
  currency: string | null;
  selected: string | null;
  onSelect: (n: Node) => void;
}) {
  const maxCpc = Math.max(...nodes.map((n) => n.bid_pressure.value!), 1);
  const maxDemand = Math.max(...nodes.map((n) => n.search_demand.value ?? 0), 1);
  const x = (share: number) => PAD.left + share * plotW;
  const y = (cpc: number) => PAD.top + plotH - (cpc / maxCpc) * plotH;
  const radius = (n: Node) => 3 + 9 * Math.sqrt((n.search_demand.value ?? 0) / maxDemand);
  const money = (micros: number) =>
    currency ? formatMoney(micros, currency) : String(micros / 1_000_000);
  const press = (n: Node) => (event: KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(n);
    }
  };
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full text-muted-foreground"
      role="group"
      aria-label={`Competitive Map: ${nodes.length} keywords and searches`}
    >
      <rect
        x={PAD.left}
        y={PAD.top}
        width={plotW}
        height={plotH}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.25}
      />
      <path
        d={`M${x(0.5)} ${PAD.top}V${PAD.top + plotH}M${PAD.left} ${y(maxCpc / 2)}H${PAD.left + plotW}`}
        stroke="currentColor"
        strokeOpacity={0.15}
        strokeDasharray="3 3"
      />
      {[0, 0.5, 1].map((share) => (
        <text
          key={share}
          x={x(share)}
          y={PAD.top + plotH + 12}
          fontSize="8"
          textAnchor="middle"
          fill="currentColor"
        >
          {pct(share)}
        </text>
      ))}
      <text x={PAD.left + plotW / 2} y={H - 4} fontSize="9" textAnchor="middle" fill="currentColor">
        Competition: searches lost to others’ ad rank
      </text>
      <text x={PAD.left - 4} y={PAD.top + 8} fontSize="8" textAnchor="end" fill="currentColor">
        {money(maxCpc)}
      </text>
      <text x={PAD.left - 4} y={PAD.top + plotH} fontSize="8" textAnchor="end" fill="currentColor">
        {money(0)}
      </text>
      <text
        x={10}
        y={PAD.top + plotH / 2}
        fontSize="9"
        textAnchor="middle"
        fill="currentColor"
        transform={`rotate(-90 10 ${PAD.top + plotH / 2})`}
      >
        Cost per click paid
      </text>
      {nodes.map((n) => {
        const cx = x(n.competition.value!);
        const cy = y(n.bid_pressure.value!);
        const r = radius(n);
        const color = NODE_COLOR[n.kind];
        return (
          <g
            key={n.id}
            role="button"
            tabIndex={0}
            aria-label={`${NODE_LABEL[n.kind]} ${n.theme}`}
            onClick={() => onSelect(n)}
            onKeyDown={press(n)}
            className="cursor-pointer outline-none [&:focus-visible>circle:last-of-type]:stroke-foreground"
          >
            <title>{n.theme}</title>
            <circle cx={cx} cy={cy} r={Math.max(r + 3, 9)} fill="transparent" />
            <circle
              cx={cx}
              cy={cy}
              r={r}
              fill={n.confidence === 'low' ? 'var(--card)' : color}
              fillOpacity={n.confidence === 'medium' ? 0.55 : 0.85}
              stroke={color}
              strokeWidth={1.5}
              strokeDasharray={n.confidence === 'low' ? '2 2' : undefined}
              className={cn(selected === n.id && 'stroke-foreground')}
            />
          </g>
        );
      })}
    </svg>
  );
}

function FigureRow({
  label,
  figure,
  show,
}: {
  label: string;
  figure: MapFigure;
  show: (value: number) => string;
}) {
  return (
    <div className="space-y-1 px-3 py-2">
      <div className="flex items-center justify-between gap-3">
        <dt className="font-medium">{label}</dt>
        <dd className="flex items-center gap-2 tabular-nums">
          {figure.value === null ? '—' : show(figure.value)}
          <KindBadge kind={figure.kind} />
        </dd>
      </div>
      <p className="text-xs text-muted-foreground">{figure.note}</p>
    </div>
  );
}

function NodeDetail({ n, currency }: { n: Node; currency: string | null }) {
  const money = (micros: number) =>
    currency ? formatMoney(micros, currency) : String(micros / 1_000_000);
  const p = n.customer_performance;
  return (
    <div className="space-y-5 px-4 pb-6 text-sm">
      <section className="space-y-2">
        <h3 className="font-semibold">AdNest recommends</h3>
        <p>{n.recommendation.action}</p>
        <p className="text-xs text-muted-foreground">
          {n.recommendation.requires_approval
            ? 'Nothing changes in Google Ads until a change is proposed and an owner approves it.'
            : 'Nothing to approve: AdNest changes nothing here.'}
        </p>
      </section>
      <section className="space-y-1">
        <h3 className="font-semibold">Where it sits</h3>
        <dl className="divide-y rounded-lg border">
          <FigureRow label="Competition" figure={n.competition} show={pct} />
          <FigureRow label="Cost per click" figure={n.bid_pressure} show={money} />
          <FigureRow
            label="Demand you saw"
            figure={n.search_demand}
            show={(v) => `${v.toLocaleString()} impressions`}
          />
        </dl>
      </section>
      <section className="space-y-1">
        <h3 className="font-semibold">Your results (30 days)</h3>
        <p className="text-muted-foreground tabular-nums">
          {p.clicks.toLocaleString()} clicks · {money(p.cost_micros)} spent · {p.conversions}{' '}
          conversions
          {p.cost_per_conversion_micros !== null
            ? ` · ${money(p.cost_per_conversion_micros)} each`
            : ''}
        </p>
        <p className="text-xs text-muted-foreground">
          Confidence {LEVEL_LABEL[n.confidence].toLowerCase()}, from the number of clicks.
        </p>
      </section>
      <section className="space-y-1">
        <h3 className="flex items-center gap-2 font-semibold">
          Business relevance
          {n.business_relevance.level ? (
            <Badge variant="outline">{LEVEL_LABEL[n.business_relevance.level]}</Badge>
          ) : (
            <Badge variant="secondary">Unknown</Badge>
          )}
          <KindBadge kind="estimated" />
        </h3>
        {n.business_relevance.reasons.length > 0 ? (
          <ul className="list-disc pl-5 text-muted-foreground">
            {n.business_relevance.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">
            No conversions, product link or market research ties it to your business yet.
          </p>
        )}
      </section>
      <section className="space-y-1">
        <h3 className="font-semibold">Evidence</h3>
        <ul className="divide-y rounded-lg border">
          {n.evidence.map((e, i) => (
            <li key={`${e.label}-${i}`} className="flex justify-between gap-4 px-3 py-2">
              <span className="min-w-0 break-words text-muted-foreground">
                {e.label}
                {e.url ? (
                  <a
                    href={e.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="ml-1 inline-flex items-center text-brand underline-offset-2 hover:underline"
                  >
                    source
                    <ExternalLinkIcon className="ml-0.5 size-3" aria-hidden />
                  </a>
                ) : null}
              </span>
              <span className="flex shrink-0 items-start gap-2 text-right font-medium">
                <span className="max-w-56 break-words">{e.value}</span>
                <KindBadge kind={e.kind} />
              </span>
            </li>
          ))}
        </ul>
      </section>
      <p className="text-xs text-muted-foreground">
        Campaign{n.campaigns.length === 1 ? '' : 's'}: {n.campaigns.map((c) => c.name).join(', ')}
      </p>
    </div>
  );
}

/**
 * Competitive Map: each keyword, and each search that cost money without being a keyword,
 * placed by competition (searches lost to others' ad rank) and the price per click paid;
 * size is the impressions the ads got. Every figure is labelled reported, derived or
 * estimated; unknown ones stay off the map and say why. Nothing here changes anything.
 */
export function CompetitiveMapCard() {
  const query = useCompetitiveMap();
  const [open, setOpen] = useState<Node | null>(null);
  const [campaign, setCampaign] = useState(ALL);
  const [product, setProduct] = useState(ALL);
  const data = query.data;

  const { campaigns, products, plotted, offMap } = useMemo(() => {
    const all = data?.opportunities ?? [];
    const campaigns = new Map(all.flatMap((n) => n.campaigns.map((c) => [c.id, c.name])));
    const products = [...new Set(all.flatMap((n) => n.products))].sort();
    const shown = all.filter(
      (n) =>
        (campaign === ALL || n.campaigns.some((c) => c.id === campaign)) &&
        (product === ALL || n.products.includes(product)),
    );
    return {
      campaigns: [...campaigns],
      products,
      plotted: shown.filter((n) => n.competition.value !== null && n.bid_pressure.value !== null),
      offMap: shown.filter((n) => n.competition.value === null || n.bid_pressure.value === null),
    };
  }, [data, campaign, product]);

  return (
    <Card className="mt-4 p-5">
      <CardHeader className="px-0 pt-0">
        <CardTitle className="flex items-center gap-2">
          <ActivityIcon aria-hidden />
          Competitive Map
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 px-0">
        <DataState query={query} loadingRows={4}>
          {(map) =>
            !map.has_google_ads ? (
              <p className="text-sm text-muted-foreground">
                Connect Google Ads and AdNest will map where you compete here.
              </p>
            ) : map.opportunities.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No keyword or search had impressions from {map.period.from} to {map.period.to}.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  <Select value={campaign} onValueChange={setCampaign}>
                    <SelectTrigger className="w-56" aria-label="Campaign">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>All campaigns</SelectItem>
                      {campaigns.map(([id, name]) => (
                        <SelectItem key={id} value={id}>
                          {name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {products.length > 0 ? (
                    <Select value={product} onValueChange={setProduct}>
                      <SelectTrigger className="w-56" aria-label="Product">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL}>All products</SelectItem>
                        {products.map((title) => (
                          <SelectItem key={title} value={title}>
                            {title}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : null}
                </div>
                {plotted.length > 0 ? (
                  <MapPlot
                    nodes={plotted}
                    currency={map.currency}
                    selected={open?.id ?? null}
                    onSelect={setOpen}
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Nothing here has both figures the map needs.
                  </p>
                )}
                <ChartLegend
                  items={[
                    { name: 'Keywords', color: NODE_COLOR.keyword },
                    { name: 'Searches that are not keywords', color: NODE_COLOR.search_term },
                  ]}
                />
                <p className="text-xs text-muted-foreground">
                  {map.period.from} to {map.period.to}. Size: impressions. Hollow: few clicks behind
                  it.
                </p>
                {offMap.length > 0 ? (
                  <section className="space-y-1">
                    <h3 className="text-sm font-semibold">Not on the map (a figure is unknown)</h3>
                    <ul className="flex flex-wrap gap-2">
                      {offMap.map((n) => (
                        <li key={n.id}>
                          <button
                            type="button"
                            onClick={() => setOpen(n)}
                            className="rounded-md border px-2 py-1 text-xs hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
                          >
                            {n.theme}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
                {map.competitor_evidence.length > 0 ? (
                  <section className="space-y-1">
                    <h3 className="text-sm font-semibold">Public competitor evidence</h3>
                    <ul className="space-y-1 text-sm">
                      {map.competitor_evidence.map((f, i) => (
                        <li key={i} className="flex flex-wrap items-center gap-2">
                          <span>{f.observation}</span>
                          <KindBadge kind={f.basis === 'fact' ? 'reported' : 'estimated'} />
                          {f.sources.slice(0, 2).map((s) => (
                            <a
                              key={s.url}
                              href={s.url}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="inline-flex items-center text-xs text-brand underline-offset-2 hover:underline"
                            >
                              source
                              <ExternalLinkIcon className="ml-0.5 size-3" aria-hidden />
                            </a>
                          ))}
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
              </>
            )
          }
        </DataState>
        {data ? (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">
              What this map cannot show
            </summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
              {data.unavailable.map((u) => (
                <li key={u.name}>
                  <span className="font-medium text-foreground">{u.name}:</span> {u.reason}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </CardContent>
      <Sheet open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
        <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
          {open && data ? (
            <>
              <SheetHeader>
                <SheetTitle>{open.theme}</SheetTitle>
                <SheetDescription>
                  {NODE_LABEL[open.kind]}
                  {open.match_type ? ` · ${open.match_type} match` : ''}
                </SheetDescription>
              </SheetHeader>
              <NodeDetail n={open} currency={data.currency} />
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </Card>
  );
}
