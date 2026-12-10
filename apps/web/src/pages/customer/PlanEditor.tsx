import { useId, useState } from 'react';
import type {
  CampaignPlan,
  NoTrackingObjective,
  PlanBiddingStrategy,
  PlanKeyword,
  UpdateCampaignPlanInput,
} from '@adnest/shared';
import { AWARENESS_TARGET, conversionTrackingOn, PLAN_MAX_AD_GROUPS } from '@adnest/shared';
import { toast } from 'sonner';
import { FormError } from '@/components/FormField';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useEditCampaignPlan } from '@/hooks/queries';
import { errorMessage } from '@/lib/format';
import { inputToMicros } from '@/lib/money';

const SELECT =
  'h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const AREA =
  'w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm dark:bg-input/30';

const BIDDING_OPTIONS: Array<[PlanBiddingStrategy, string]> = [
  ['maximize_clicks', 'Maximize clicks'],
  ['maximize_conversions', 'Maximize conversions'],
  ['target_cpa', 'Target cost per conversion'],
];

const OBJECTIVE_OPTIONS: Array<[NoTrackingObjective, string]> = [
  ['traffic', 'Traffic: as many clicks as the budget allows'],
  ['awareness', 'Awareness: be seen at the top of the search results'],
];

/** "[running shoes]" is exact, "\"running shoes\"" or plain words are phrase. */
export function parseKeywordLines(text: string): PlanKeyword[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const exact = /^\[(.+)\]$/.exec(line);
      if (exact) return { text: exact[1]!.trim(), match_type: 'exact' as const };
      const phrase = /^["“”](.+)["“”]$/.exec(line);
      return { text: (phrase ? phrase[1]! : line).trim(), match_type: 'phrase' as const };
    });
}

const keywordLines = (list: PlanKeyword[]) =>
  list.map((k) => (k.match_type === 'exact' ? `[${k.text}]` : `"${k.text}"`)).join('\n');
const lines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
const moneyText = (micros: number | null) =>
  micros === null ? '' : (micros / 1_000_000).toFixed(2).replace(/\.00$/, '');

type GroupForm = {
  name: string;
  theme: string;
  keywords: string;
  negatives: string;
  headlines: string;
  descriptions: string;
  path1: string;
  path2: string;
};

function toGroupForm(group: CampaignPlan['plan']['ad_groups'][number]): GroupForm {
  return {
    name: group.name,
    theme: group.theme,
    keywords: keywordLines(group.keywords),
    negatives: keywordLines(group.negative_keywords),
    headlines: group.ad?.headlines.join('\n') ?? '',
    descriptions: group.ad?.descriptions.join('\n') ?? '',
    path1: group.ad?.path1 ?? '',
    path2: group.ad?.path2 ?? '',
  };
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: (id: string) => React.ReactNode;
}) {
  const id = useId();
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/**
 * Changing a plan before it is created. The API checks every change again: Google's limits,
 * keyword rules and what the account's evidence allows for bidding refuse it (the reasons are
 * shown here); AdNest's stricter fact rules come back as warnings on the plan.
 */
export function PlanEditor({ plan: record, onDone }: { plan: CampaignPlan; onDone: () => void }) {
  const save = useEditCampaignPlan();
  const { plan } = record;
  const [name, setName] = useState(plan.name);
  const [budget, setBudget] = useState(moneyText(plan.daily_budget_micros));
  const [tracking, setTracking] = useState(conversionTrackingOn(plan));
  const [objective, setObjective] = useState<NoTrackingObjective>(plan.objective ?? 'traffic');
  const [strategy, setStrategy] = useState<PlanBiddingStrategy>(
    // Target impression share belongs to awareness; with tracking on it starts at clicks.
    plan.bidding.strategy === 'target_impression_share' ? 'maximize_clicks' : plan.bidding.strategy,
  );
  const [target, setTarget] = useState(moneyText(plan.bidding.target_cpa_micros));
  const [ceiling, setCeiling] = useState(moneyText(plan.bidding.cpc_bid_ceiling_micros ?? null));
  const [locations, setLocations] = useState(plan.locations.join('\n'));
  const [finalUrl, setFinalUrl] = useState(plan.final_url ?? '');
  const [negatives, setNegatives] = useState(keywordLines(plan.negative_keywords));
  const [groups, setGroups] = useState<GroupForm[]>(plan.ad_groups.map(toGroupForm));
  const [error, setError] = useState<string | null>(null);

  const setGroup = (index: number, change: Partial<GroupForm>) =>
    setGroups((list) => list.map((g, i) => (i === index ? { ...g, ...change } : g)));

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const daily = inputToMicros(budget);
    const targetMicros = inputToMicros(target);
    const ceilingMicros = inputToMicros(ceiling);
    if (Number.isNaN(daily) || Number.isNaN(targetMicros) || Number.isNaN(ceilingMicros)) {
      setError('Enter amounts like 25 or 25.50.');
      return;
    }
    const body: UpdateCampaignPlanInput = {
      name: name.trim(),
      daily_budget_micros: daily,
      conversion_tracking_enabled: tracking,
      objective: tracking ? null : objective,
      // Without tracking the API sets the bidding from the objective.
      bidding: tracking
        ? { strategy, target_cpa_micros: strategy === 'target_cpa' ? targetMicros : null }
        : {
            strategy: objective === 'awareness' ? 'target_impression_share' : 'maximize_clicks',
            target_cpa_micros: null,
            cpc_bid_ceiling_micros: objective === 'awareness' ? ceilingMicros : null,
          },
      locations: lines(locations),
      final_url: finalUrl.trim() || null,
      negative_keywords: parseKeywordLines(negatives),
      ad_groups: groups.map((g) => {
        const headlines = lines(g.headlines);
        const descriptions = lines(g.descriptions);
        return {
          name: g.name.trim(),
          theme: g.theme.trim(),
          keywords: parseKeywordLines(g.keywords),
          negative_keywords: parseKeywordLines(g.negatives),
          ad:
            headlines.length === 0 && descriptions.length === 0
              ? null
              : {
                  headlines,
                  descriptions,
                  path1: g.path1.trim() || null,
                  path2: g.path2.trim() || null,
                },
        };
      }),
    };
    save.mutate(
      { id: record.id, input: body },
      {
        onSuccess: (saved) => {
          toast.success(
            saved.checks.warnings.length > 0
              ? 'Plan saved, with warnings to look at'
              : 'Plan saved',
          );
          onDone();
        },
        onError: (failure) => setError(errorMessage(failure)),
      },
    );
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Campaign name">
          {(id) => (
            <Input id={id} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          )}
        </Field>
        <Field label={`Daily budget (${plan.currency})`} hint="Leave empty to decide later.">
          {(id) => (
            <Input
              id={id}
              value={budget}
              inputMode="decimal"
              onChange={(e) => setBudget(e.target.value)}
            />
          )}
        </Field>
        <Field
          label="Conversion tracking"
          hint={
            tracking
              ? 'Judged by sales or leads. AdNest switches it on only once tracking records them.'
              : 'Judged by impressions, clicks, click rate, cost per click and spend. No conversion action or tag is needed.'
          }
        >
          {(id) => (
            <select
              id={id}
              className={SELECT}
              value={tracking ? 'on' : 'off'}
              onChange={(e) => setTracking(e.target.value === 'on')}
            >
              <option value="on">Conversion tracking enabled</option>
              <option value="off">No conversion tracking</option>
            </select>
          )}
        </Field>
        {tracking ? (
          <Field
            label="Bidding"
            hint="AdNest checks this against your conversion tracking and conversions."
          >
            {(id) => (
              <select
                id={id}
                className={SELECT}
                value={strategy}
                onChange={(e) => setStrategy(e.target.value as PlanBiddingStrategy)}
              >
                {BIDDING_OPTIONS.map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </select>
            )}
          </Field>
        ) : (
          <Field
            label="What the campaign is for"
            hint={
              objective === 'awareness'
                ? `Bids with Target impression share: Google aims for the top of the results in ${AWARENESS_TARGET.fraction_micros / 10_000}% of searches.`
                : 'Bids with Maximize clicks.'
            }
          >
            {(id) => (
              <select
                id={id}
                className={SELECT}
                value={objective}
                onChange={(e) => setObjective(e.target.value as NoTrackingObjective)}
              >
                {OBJECTIVE_OPTIONS.map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        {!tracking && objective === 'awareness' ? (
          <Field
            label={`Highest amount to pay for a click (${plan.currency})`}
            hint="Google needs one for this bidding. It cannot be more than the daily budget."
          >
            {(id) => (
              <Input
                id={id}
                value={ceiling}
                inputMode="decimal"
                onChange={(e) => setCeiling(e.target.value)}
              />
            )}
          </Field>
        ) : null}
        {tracking && strategy === 'target_cpa' ? (
          <Field label={`Target cost per conversion (${plan.currency})`}>
            {(id) => (
              <Input
                id={id}
                value={target}
                inputMode="decimal"
                onChange={(e) => setTarget(e.target.value)}
              />
            )}
          </Field>
        ) : null}
        <Field label="Where to show the ads (one place per line)">
          {(id) => (
            <textarea
              id={id}
              rows={2}
              className={AREA}
              value={locations}
              onChange={(e) => setLocations(e.target.value)}
            />
          )}
        </Field>
        <Field label="Page the ads lead to">
          {(id) => (
            <Input
              id={id}
              value={finalUrl}
              inputMode="url"
              onChange={(e) => setFinalUrl(e.target.value)}
            />
          )}
        </Field>
      </div>

      <p className="text-xs text-muted-foreground">
        Keywords: one per line. Write <code>[words]</code> for exact match and <code>"words"</code>{' '}
        (or just the words) for phrase match.
      </p>

      {groups.map((group, index) => (
        <fieldset key={index} className="space-y-3 rounded-lg border p-3">
          <legend className="px-1 text-sm font-medium">Ad group {index + 1}</legend>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Name">
              {(id) => (
                <Input
                  id={id}
                  value={group.name}
                  maxLength={100}
                  onChange={(e) => setGroup(index, { name: e.target.value })}
                />
              )}
            </Field>
            <Field label="What searches it is for">
              {(id) => (
                <Input
                  id={id}
                  value={group.theme}
                  maxLength={200}
                  onChange={(e) => setGroup(index, { theme: e.target.value })}
                />
              )}
            </Field>
            <Field label="Keywords">
              {(id) => (
                <textarea
                  id={id}
                  rows={5}
                  className={AREA}
                  value={group.keywords}
                  onChange={(e) => setGroup(index, { keywords: e.target.value })}
                />
              )}
            </Field>
            <Field label="Not for these searches">
              {(id) => (
                <textarea
                  id={id}
                  rows={5}
                  className={AREA}
                  value={group.negatives}
                  onChange={(e) => setGroup(index, { negatives: e.target.value })}
                />
              )}
            </Field>
            <Field label="Headlines (one per line, 3 to 15, up to 30 characters)">
              {(id) => (
                <textarea
                  id={id}
                  rows={6}
                  className={AREA}
                  value={group.headlines}
                  onChange={(e) => setGroup(index, { headlines: e.target.value })}
                />
              )}
            </Field>
            <Field label="Descriptions (one per line, 2 to 4, up to 90 characters)">
              {(id) => (
                <textarea
                  id={id}
                  rows={6}
                  className={AREA}
                  value={group.descriptions}
                  onChange={(e) => setGroup(index, { descriptions: e.target.value })}
                />
              )}
            </Field>
            <Field label="Display path 1 (optional)">
              {(id) => (
                <Input
                  id={id}
                  value={group.path1}
                  maxLength={15}
                  onChange={(e) => setGroup(index, { path1: e.target.value })}
                />
              )}
            </Field>
            <Field label="Display path 2 (optional)">
              {(id) => (
                <Input
                  id={id}
                  value={group.path2}
                  maxLength={15}
                  onChange={(e) => setGroup(index, { path2: e.target.value })}
                />
              )}
            </Field>
          </div>
          {groups.length > 1 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setGroups((list) => list.filter((_, i) => i !== index))}
            >
              Remove this ad group
            </Button>
          ) : null}
        </fieldset>
      ))}
      {groups.length < PLAN_MAX_AD_GROUPS ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            setGroups((list) => [
              ...list,
              {
                name: '',
                theme: '',
                keywords: '',
                negatives: '',
                headlines: '',
                descriptions: '',
                path1: '',
                path2: '',
              },
            ])
          }
        >
          Add an ad group
        </Button>
      ) : null}

      <Field label="Searches the whole campaign avoids (one per line)">
        {(id) => (
          <textarea
            id={id}
            rows={4}
            className={AREA}
            value={negatives}
            onChange={(e) => setNegatives(e.target.value)}
          />
        )}
      </Field>

      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? 'Saving…' : 'Save changes'}
        </Button>
        <Button type="button" variant="outline" onClick={onDone} disabled={save.isPending}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
