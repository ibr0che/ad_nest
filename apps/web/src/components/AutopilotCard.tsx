import { useState, type FormEvent } from 'react';
import type { AutopilotStatus } from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { FormError } from '@/components/FormField';
import { DataState } from '@/components/states';
import { NotAvailableNote } from '@/components/NotAvailableNote';
import { useSavedNote } from '@/components/SavedNote';
import { FoldSection, MoreInfo, SwitchRow } from '@/components/Fold';
import { ChevronRightIcon } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAutopilot, useUpdateAutopilot } from '@/hooks/queries';
import { errorMessage } from '@/lib/format';
import { formatMoney, inputToMicros } from '@/lib/money';

const INPUT =
  'h-9 w-full rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60';

type Mode = { label: string; tone: 'success' | 'secondary' | 'warning' | 'outline' };
const AUTOMATIC: Mode = { label: 'Automatic', tone: 'success' };
const PREPARES: Mode = { label: 'AdNest may prepare', tone: 'secondary' };
const ASK: Mode = { label: 'Approval required', tone: 'outline' };
const ALWAYS_ASK: Mode = { label: 'Always ask', tone: 'warning' };

type Choices = {
  active: boolean;
  allowDecrease: boolean;
  allowIncrease: boolean;
  maxDecrease: string;
  maxIncrease: string;
  writeIdeas: boolean;
  writePlans: boolean;
  proposeRemovals: boolean;
};

/**
 * What AdNest does in plain words, from the choices on screen. Only a summary: the API's
 * Autopilot policy decides every change, whatever this shows.
 */
function ControlSummary({ c }: { c: Choices }) {
  const budgets = c.active && (c.allowDecrease || c.allowIncrease);
  const limits = [
    c.allowDecrease ? `cuts up to ${c.maxDecrease}%` : null,
    c.allowIncrease ? `raises up to ${c.maxIncrease}% under your daily spend ceiling` : null,
  ].filter(Boolean);
  const rows: Array<{ name: string; mode: Mode; note: string }> = [
    {
      name: 'Monitoring',
      mode: AUTOMATIC,
      note: 'AdNest checks your campaigns after every sync and flags what needs attention.',
    },
    {
      name: 'Budget adjustments',
      mode: budgets ? { label: 'Automatic within your limits', tone: 'success' } : ASK,
      note: budgets
        ? `Within your percentage limits: ${limits.join(', ')}. Anything bigger waits for you.`
        : 'AdNest proposes budget changes and you approve each one.',
    },
    {
      name: 'Ad ideas',
      mode: c.active && c.writeIdeas ? PREPARES : ASK,
      note: 'Publishing a new ad always follows your approval.',
    },
    {
      name: 'Campaign plans',
      mode: c.active && c.writePlans ? PREPARES : ASK,
      note: 'Launching follows your approval. New campaigns are created paused.',
    },
    {
      name: 'Bidding changes',
      mode: ASK,
      note: 'Bids, keywords and bidding strategy always wait for your approval.',
    },
    {
      name: 'Campaign removal',
      mode: ALWAYS_ASK,
      note: c.proposeRemovals
        ? 'AdNest may spot a campaign wasting money and ask you. Only you can approve a removal.'
        : 'Only you can approve a removal. Removing a campaign is permanent.',
    },
  ];
  // Each row shows its name and badge; the explanation opens from the row.
  return (
    <ul className="divide-y rounded-lg border" aria-label="What AdNest does">
      {rows.map((row) => (
        <li key={row.name}>
          <details className="group">
            <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-3 py-2.5 outline-none hover:bg-foreground/5 focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
              <span className="flex items-center gap-1.5 text-sm font-medium">
                <ChevronRightIcon
                  aria-hidden
                  className="size-3.5 text-muted-foreground transition-transform group-open:rotate-90"
                />
                {row.name}
              </span>
              <Badge variant={row.mode.tone}>{row.mode.label}</Badge>
            </summary>
            <p className="px-3 pb-3 pl-8 text-sm text-muted-foreground">{row.note}</p>
          </details>
        </li>
      ))}
    </ul>
  );
}

function Lists({ status }: { status: AutopilotStatus }) {
  return (
    <FoldSection title="Exactly what AdNest may and may not do">
      <div className="grid gap-4 sm:grid-cols-2">
        <section className="space-y-2">
          <h3 className="text-sm font-medium">What AdNest may do on its own, when you allow it</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {status.automatic_actions.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Always needs your approval</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {status.always_need_approval.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      </div>
    </FoldSection>
  );
}

function Settings({ status, canEdit }: { status: AutopilotStatus; canEdit: boolean }) {
  const save = useUpdateAutopilot();
  const saved = useSavedNote();
  const s = status.settings;
  const currency = status.currency ?? 'USD';
  const [enabled, setEnabled] = useState(s.enabled);
  const [allowDecrease, setAllowDecrease] = useState(s.allow_budget_decrease);
  const [allowIncrease, setAllowIncrease] = useState(s.allow_budget_increase);
  const [maxDecrease, setMaxDecrease] = useState(String(s.max_decrease_pct));
  const [maxIncrease, setMaxIncrease] = useState(String(s.max_increase_pct));
  const [ceiling, setCeiling] = useState(
    s.max_daily_spend_micros === null ? '' : String(s.max_daily_spend_micros / 1_000_000),
  );
  const w = status.writing;
  const [writeIdeas, setWriteIdeas] = useState(w.write_ad_ideas);
  const [writePlans, setWritePlans] = useState(w.write_campaign_plans);
  const [writeFollowUps, setWriteFollowUps] = useState(w.write_followup_ads);
  const [ideasPerWeek, setIdeasPerWeek] = useState(String(w.max_idea_batches_per_week));
  const [plansPerWeek, setPlansPerWeek] = useState(String(w.max_plans_per_week));
  const r = status.removal;
  const [proposeRemovals, setProposeRemovals] = useState(r.remove_wasteful_campaigns);
  const [onlyAdNest, setOnlyAdNest] = useState(r.only_adnest_campaigns);
  const [error, setError] = useState<string | null>(null);
  const locked = !canEdit || save.isPending;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const decrease = Number(maxDecrease);
    const increase = Number(maxIncrease);
    const ceilingMicros = inputToMicros(ceiling);
    if (![decrease, increase].every((n) => Number.isInteger(n) && n >= 1 && n <= 20)) {
      setError(
        'Limits are whole percentages from 1 to 20 (AdNest never changes a budget by more than 20% at once).',
      );
      return;
    }
    if (Number.isNaN(ceilingMicros) || ceilingMicros === 0) {
      setError('Type the daily spend ceiling as an amount, such as 500.');
      return;
    }
    if (allowIncrease && ceilingMicros === null) {
      setError('Automatic raises need a maximum daily spend.');
      return;
    }
    const ideas = Number(ideasPerWeek);
    const plans = Number(plansPerWeek);
    if (!Number.isInteger(ideas) || ideas < 1 || ideas > 14) {
      setError('Ad idea batches a week is a whole number from 1 to 14.');
      return;
    }
    if (!Number.isInteger(plans) || plans < 1 || plans > 7) {
      setError('Campaign plans a week is a whole number from 1 to 7.');
      return;
    }
    try {
      await save.mutateAsync({
        enabled,
        allow_budget_decrease: allowDecrease,
        allow_budget_increase: allowIncrease,
        max_decrease_pct: decrease,
        max_increase_pct: increase,
        max_daily_spend_micros: ceilingMicros,
        writing: {
          write_ad_ideas: writeIdeas,
          write_campaign_plans: writePlans,
          write_followup_ads: writeFollowUps,
          max_idea_batches_per_week: ideas,
          max_plans_per_week: plans,
        },
        removal: {
          remove_wasteful_campaigns: proposeRemovals,
          only_adnest_campaigns: onlyAdNest,
        },
      });
      saved.flash(enabled ? 'AdNest Control saved' : 'AdNest will not act on its own');
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const writingOn = [writeIdeas, writePlans, writeFollowUps].filter(Boolean).length;
  const removalOn = [proposeRemovals, onlyAdNest].filter(Boolean).length;

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <ControlSummary
        c={{
          active: enabled,
          allowDecrease,
          allowIncrease,
          maxDecrease,
          maxIncrease,
          writeIdeas,
          writePlans,
          proposeRemovals,
        }}
      />

      <div className="space-y-2 rounded-lg border p-3">
        <SwitchRow
          label="Let AdNest act on its own within these limits (Autopilot)"
          hint="Off, AdNest only proposes and you approve everything."
        >
          <Switch
            checked={enabled}
            disabled={locked}
            onChange={(e) => setEnabled(e.target.checked)}
          />
        </SwitchRow>
        <MoreInfo>
          <p>
            On, it may apply budget changes within your limits and prepare ads and plans for you,
            only on figures less than a day old. Each change goes through the same checks as your
            own approval and is read back from Google Ads afterwards.
          </p>
        </MoreInfo>
      </div>

      <fieldset id="spending-limits" className="space-y-3 rounded-lg border p-3" disabled={locked}>
        <legend className="px-1 text-sm font-medium">Budget adjustments</legend>
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_15rem]">
          <SwitchRow label="Lower budgets automatically">
            <Switch checked={allowDecrease} onChange={(e) => setAllowDecrease(e.target.checked)} />
          </SwitchRow>
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Largest automatic decrease (%)</span>
            <input
              className={INPUT}
              inputMode="numeric"
              value={maxDecrease}
              onChange={(e) => setMaxDecrease(e.target.value)}
            />
          </label>
          <SwitchRow label="Raise budgets automatically">
            <Switch checked={allowIncrease} onChange={(e) => setAllowIncrease(e.target.checked)} />
          </SwitchRow>
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Largest automatic increase (%)</span>
            <input
              className={INPUT}
              inputMode="numeric"
              value={maxIncrease}
              onChange={(e) => setMaxIncrease(e.target.value)}
            />
          </label>
        </div>
        <label className="block space-y-1 text-sm">
          <span className="text-muted-foreground">
            Maximum daily spend across switched-on campaigns ({currency}), needed for raises
          </span>
          <input
            className={INPUT}
            inputMode="decimal"
            value={ceiling}
            onChange={(e) => setCeiling(e.target.value)}
            placeholder="e.g. 500"
          />
        </label>
      </fieldset>

      <FoldSection title="Ads & plans" count={`${writingOn} on`}>
        <fieldset className="space-y-3" disabled={locked}>
          <p className="text-sm text-muted-foreground">
            Autopilot keeps an ad and a campaign ready for you to decide on. It never approves them:
            a new ad or campaign is only created, paused, once you approve it.
          </p>
          <SwitchRow label="Fresh ad ideas">
            <Switch checked={writeIdeas} onChange={(e) => setWriteIdeas(e.target.checked)} />
          </SwitchRow>
          <SwitchRow label="New campaigns">
            <Switch checked={writePlans} onChange={(e) => setWritePlans(e.target.checked)} />
          </SwitchRow>
          <SwitchRow label="A second ad for campaigns AdNest created">
            <Switch
              checked={writeFollowUps}
              onChange={(e) => setWriteFollowUps(e.target.checked)}
            />
          </SwitchRow>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span className="text-muted-foreground">Ad idea batches a week, at most</span>
              <input
                className={INPUT}
                inputMode="numeric"
                value={ideasPerWeek}
                onChange={(e) => setIdeasPerWeek(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className="text-muted-foreground">Campaign plans a week, at most</span>
              <input
                className={INPUT}
                inputMode="numeric"
                value={plansPerWeek}
                onChange={(e) => setPlansPerWeek(e.target.value)}
              />
            </label>
          </div>
          <MoreInfo>
            <p>
              Fresh ad ideas: new ads for your running Search campaigns, starting with one whose
              click rate is falling.
            </p>
            <p>
              New campaigns: a plan for a product no campaign advertises yet, best sellers first, or
              for what your business sells when nothing is running.
            </p>
            <p>A second ad: once a campaign AdNest created has run for two weeks.</p>
          </MoreInfo>
        </fieldset>
      </FoldSection>

      <FoldSection title="Campaign removal: always ask" count={`${removalOn} on`}>
        <fieldset className="space-y-3" disabled={locked}>
          <p className="text-sm text-muted-foreground">
            Removing is permanent. Only an owner approves a removal.
          </p>
          <SwitchRow label="Ask me about campaigns that waste money">
            <Switch
              checked={proposeRemovals}
              onChange={(e) => setProposeRemovals(e.target.checked)}
            />
          </SwitchRow>
          <SwitchRow label="Only campaigns AdNest created">
            <Switch checked={onlyAdNest} onChange={(e) => setOnlyAdNest(e.target.checked)} />
          </SwitchRow>
          <MoreInfo>
            <p>
              AdNest never removes a campaign by itself: Google Ads never switches a removed
              campaign back on. AdNest counts a campaign as wasting money only when it is running,
              has been running for more than {status.removal_rule.days} days, spent money on at
              least {status.removal_rule.min_clicks} clicks in the last {status.removal_rule.days}{' '}
              days and brought no sales or leads, while conversion tracking was recording them.
            </p>
            <p>
              While Autopilot is on, AdNest proposes one such campaign at a time; it waits on the
              Campaigns page. With &ldquo;Only campaigns AdNest created&rdquo; off, it may pick any
              campaign. Your own Delete button works on any campaign either way.
            </p>
          </MoreInfo>
        </fieldset>
      </FoldSection>

      <MoreInfo label="Where to see what Autopilot did">
        <p>
          Every automatic change is listed in Activity → Approval history, marked Autopilot, with
          the limit it was checked against. What AdNest prepares waits on the Campaigns page, and
          the approval email tells the owners about it.
        </p>
      </MoreInfo>
      <FormError message={error} />
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" className="press" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save AdNest Control'}
          </Button>
          {saved.note}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Only an owner can change these settings.</p>
      )}
      {s.max_daily_spend_micros !== null ? (
        <p className="text-xs text-muted-foreground">
          Saved ceiling: {formatMoney(s.max_daily_spend_micros, currency)} a day.
        </p>
      ) : null}
    </form>
  );
}

/**
 * AdNest Control (Settings): in plain words what AdNest does by itself and what waits for an
 * owner, then the owner's Autopilot limits and the switch.
 * Shown to every organization; where Autopilot is not available it explains the feature in a
 * plain note (no plans or upgrades). The API refuses turning it on without the capability,
 * and checks it again before every automatic change.
 */
export function AutopilotCard() {
  const { user } = useCurrentUser();
  const status = useAutopilot();
  const isOwner = user.org_role === 'owner';

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          AdNest Control
          {status.data ? (
            <Badge variant={status.data.active ? 'default' : 'secondary'}>
              {status.data.active ? 'Autopilot on' : 'Autopilot off'}
            </Badge>
          ) : null}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <DataState query={status} loadingRows={3}>
          {(data) => (
            <div className="space-y-5">
              {data.available ? (
                <Settings
                  // A new key resets the form when the saved settings change.
                  key={data.settings.updated_at ?? 'new'}
                  status={data}
                  canEdit={isOwner}
                />
              ) : (
                <>
                  <ControlSummary
                    c={{
                      active: false,
                      allowDecrease: false,
                      allowIncrease: false,
                      maxDecrease: '',
                      maxIncrease: '',
                      writeIdeas: false,
                      writePlans: false,
                      proposeRemovals: false,
                    }}
                  />
                  <NotAvailableNote>
                    AdNest can apply approved kinds of routine change by itself, such as small
                    budget cuts on products that are selling out, within limits you set.
                  </NotAvailableNote>
                  {data.settings.enabled ? (
                    <p className="text-sm text-muted-foreground">
                      Your Autopilot settings are kept, but Autopilot does nothing while it is not
                      available.
                    </p>
                  ) : null}
                </>
              )}
              <Lists status={data} />
            </div>
          )}
        </DataState>
      </CardContent>
    </Card>
  );
}
