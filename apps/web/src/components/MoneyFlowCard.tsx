import type { BusinessOutcome, OutcomeModel, OutcomeStage } from '@adnest/shared';
import { Link } from 'react-router';
import { ChevronDownIcon } from '@/components/icons';
import { OTHER_COLOR, SERIES_COLORS, TREND_COLORS } from '@/components/charts';
import { DataState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useBusinessOutcome } from '@/hooks/queries';
import { formatMoney } from '@/lib/money';

export const MODEL_LABELS: Record<OutcomeModel, string> = {
  ecommerce: 'Online store',
  lead_generation: 'Leads',
  local_service: 'Local service',
  saas: 'Subscription software',
  general: 'Business',
};

const SOURCE_LABELS: Record<OutcomeStage['source'], string> = {
  google_ads: 'Google Ads',
  shopify: 'Shopify',
  zapier: 'Zapier',
};

/** Counts are whole, except Google's conversions, which can be shared between clicks. */
export function formatStage(stage: Pick<OutcomeStage, 'unit' | 'value' | 'currency'>): string {
  return stage.unit === 'money' && stage.currency
    ? formatMoney(Math.round(stage.value), stage.currency)
    : stage.value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function stageColor(stage: OutcomeStage): string {
  if (stage.key === 'refunds') return OTHER_COLOR;
  if (stage.key === 'contribution') return stage.value < 0 ? TREND_COLORS.down : TREND_COLORS.up;
  return stage.unit === 'money' ? SERIES_COLORS[1] : SERIES_COLORS[0];
}

const percent = (rate: number) =>
  `${(rate * 100).toLocaleString(undefined, { maximumFractionDigits: rate < 0.1 ? 1 : 0 })}%`;

/**
 * Money Flow: where the last 30 days' ad spend went, step by step, in this business's own
 * words. A funnel of plain figures, not a chart: the bars narrow by step, not by value, since
 * the steps are counted in different units. Only steps with real figures are drawn.
 */
export function MoneyFlowCard({ className }: { className?: string }) {
  const outcome = useBusinessOutcome();
  return (
    <Card className={className ? `p-5 ${className}` : 'p-5'}>
      <CardHeader className="px-0 pt-0">
        <CardTitle className="flex flex-wrap items-center gap-2">
          Money flow
          {outcome.data ? (
            <Badge variant="secondary">{MODEL_LABELS[outcome.data.model]}</Badge>
          ) : null}
          {outcome.data?.includes_samples ? <Badge variant="outline">Sample figures</Badge> : null}
        </CardTitle>
        <p className="text-sm text-muted-foreground">Last 30 days, from ad spend to results.</p>
      </CardHeader>
      <CardContent className="px-0">
        <DataState
          query={outcome}
          loadingRows={4}
          isEmpty={(data) => data.stages.length === 0}
          empty={{
            title: 'Nothing to show yet',
            description: 'Connect Google Ads to see where your ad spend goes.',
          }}
        >
          {(data) => <Flow outcome={data} />}
        </DataState>
      </CardContent>
    </Card>
  );
}

function Flow({ outcome }: { outcome: BusinessOutcome }) {
  const { stages } = outcome;
  // From full width down to 55%, evenly, so the shape reads as a funnel.
  const width = (index: number) =>
    stages.length > 1 ? 100 - (45 * index) / (stages.length - 1) : 100;
  return (
    <div className="space-y-4">
      <ol className="flex flex-col items-center" aria-label="Money flow">
        {stages.map((stage, index) => {
          const previous = stages[index - 1];
          return (
            <li key={stage.key} className="flex w-full flex-col items-center">
              {previous ? (
                <div className="flex items-center gap-1 py-1 text-xs text-muted-foreground">
                  <ChevronDownIcon className="size-3.5" aria-hidden />
                  {stage.rate_from_previous !== null ? (
                    <span>
                      {percent(stage.rate_from_previous)} of {previous.label.toLowerCase()}
                    </span>
                  ) : null}
                </div>
              ) : null}
              <div
                className="flex w-full items-center justify-between gap-3 rounded-lg border-l-4 px-4 py-2.5"
                style={{
                  maxWidth: `${width(index)}%`,
                  borderColor: stageColor(stage),
                  backgroundColor: `color-mix(in oklab, ${stageColor(stage)} 12%, transparent)`,
                }}
              >
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{stage.label}</span>
                  <span className="block text-xs text-muted-foreground">
                    {SOURCE_LABELS[stage.source]}
                    {stage.note ? ` · ${stage.note}` : ''}
                  </span>
                </span>
                <span className="shrink-0 text-base font-semibold tabular-nums">
                  {formatStage(stage)}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
      {outcome.missing.length > 0 ? (
        <div className="rounded-lg border border-dashed p-3 text-sm">
          <p className="font-medium">Not known yet</p>
          <ul className="mt-1 space-y-1 text-muted-foreground">
            {outcome.missing.map((item) => (
              <li key={item.label}>
                <span className="text-foreground">{item.label}:</span> {item.how}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {outcome.model_guessed ? (
        <p className="text-xs text-muted-foreground">
          These steps are a guess at your kind of business.{' '}
          <Link to="/settings/business" className="font-medium text-foreground underline">
            Tell AdNest what you do
          </Link>{' '}
          to fit them to it.
        </p>
      ) : null}
    </div>
  );
}
