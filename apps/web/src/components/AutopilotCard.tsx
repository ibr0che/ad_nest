import { useState, type FormEvent } from 'react';
import type { AutopilotStatus } from '@adnest/shared';
import { toast } from 'sonner';
import { useCurrentUser } from '@/auth/AuthContext';
import { FormError } from '@/components/FormField';
import { DataState } from '@/components/states';
import { NotAvailableNote } from '@/components/NotAvailableNote';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAutopilot, useUpdateAutopilot } from '@/hooks/queries';
import { errorMessage } from '@/lib/format';
import { formatMoney, inputToMicros } from '@/lib/money';

const INPUT =
  'h-9 w-full rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60';

function Lists({ status }: { status: AutopilotStatus }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <section className="space-y-2">
        <h3 className="text-sm font-medium">What Autopilot may do, when you allow it</h3>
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
  );
}

function Settings({ status, canEdit }: { status: AutopilotStatus; canEdit: boolean }) {
  const save = useUpdateAutopilot();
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
  const [removeWasteful, setRemoveWasteful] = useState(r.remove_wasteful_campaigns);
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
          remove_wasteful_campaigns: removeWasteful,
          only_adnest_campaigns: onlyAdNest,
        },
      });
      toast.success(enabled ? 'Autopilot settings saved' : 'Autopilot is off');
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <label className="flex items-start gap-3 rounded-lg border p-3">
        <input
          type="checkbox"
          className="mt-1 size-4"
          checked={enabled}
          disabled={locked}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        <span className="space-y-0.5">
          <span className="block text-sm font-medium">Let Autopilot apply allowed changes</span>
          <span className="block text-sm text-muted-foreground">
            Only the kinds of change below, only within your limits, and only on figures less than a
            day old. Each one goes through the same checks as your own approval and is read back
            from Google Ads afterwards.
          </span>
        </span>
      </label>

      <fieldset className="grid gap-3 sm:grid-cols-2" disabled={locked}>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={allowDecrease}
            onChange={(e) => setAllowDecrease(e.target.checked)}
          />
          Lower budgets automatically
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Largest automatic decrease (%)</span>
          <input
            className={INPUT}
            inputMode="numeric"
            value={maxDecrease}
            onChange={(e) => setMaxDecrease(e.target.value)}
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={allowIncrease}
            onChange={(e) => setAllowIncrease(e.target.checked)}
          />
          Raise budgets automatically
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Largest automatic increase (%)</span>
          <input
            className={INPUT}
            inputMode="numeric"
            value={maxIncrease}
            onChange={(e) => setMaxIncrease(e.target.value)}
          />
        </label>
        <label className="space-y-1 text-sm sm:col-span-2">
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

      <fieldset className="space-y-3 rounded-lg border p-3" disabled={locked}>
        <legend className="px-1 text-sm font-medium">Write for me</legend>
        <p className="text-sm text-muted-foreground">
          After a sync, Autopilot keeps an ad and a campaign ready in your approval list, one of
          each at a time, so there is something to decide on when you sign in. It never approves
          them: a new ad or campaign is only created, paused, once you approve it.
        </p>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4"
            checked={writeIdeas}
            onChange={(e) => setWriteIdeas(e.target.checked)}
          />
          <span>
            Fresh ad ideas
            <span className="block text-muted-foreground">
              Write new ads for your running Search campaigns, starting with one whose click rate is
              falling, and send one for approval.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4"
            checked={writePlans}
            onChange={(e) => setWritePlans(e.target.checked)}
          />
          <span>
            New campaigns
            <span className="block text-muted-foreground">
              Plan a campaign for a product no campaign advertises yet, best sellers first, or for
              what your business sells when nothing is running, and send it for approval.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4"
            checked={writeFollowUps}
            onChange={(e) => setWriteFollowUps(e.target.checked)}
          />
          <span>
            A second ad for campaigns AdNest created
            <span className="block text-muted-foreground">
              Once such a campaign has run for two weeks, write another ad for it and send it for
              approval.
            </span>
          </span>
        </label>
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
      </fieldset>

      <fieldset className="space-y-3 rounded-lg border p-3" disabled={locked}>
        <legend className="px-1 text-sm font-medium">Delete campaigns that waste money</legend>
        <p className="text-sm text-muted-foreground">
          AdNest counts a campaign as wasting money only when it is running, has been running for
          more than {status.removal_rule.days} days, spent money on at least{' '}
          {status.removal_rule.min_clicks} clicks in the last {status.removal_rule.days} days and
          brought no sales or leads, while conversion tracking was recording them. Deleting is
          permanent: Google Ads never switches a removed campaign back on.
        </p>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4"
            checked={removeWasteful}
            onChange={(e) => setRemoveWasteful(e.target.checked)}
          />
          <span>
            Let Autopilot delete them without asking
            <span className="block text-muted-foreground">
              At most one campaign a day. Left off, a deletion always waits for your approval on the
              Campaigns page.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4"
            checked={onlyAdNest}
            onChange={(e) => setOnlyAdNest(e.target.checked)}
          />
          <span>
            Only campaigns AdNest created
            <span className="block text-muted-foreground">
              Ticked, AdNest AI and Autopilot never pick a campaign you built yourself. Unticked,
              they may pick any campaign in the account. Your own Delete button works on any
              campaign either way.
            </span>
          </span>
        </label>
      </fieldset>

      <p className="text-sm text-muted-foreground">
        Every automatic change is listed in Activity → Approval history, marked Autopilot, with the
        limit it was checked against. What Autopilot writes waits on the Campaigns page, and the
        approval email below tells the owners about it.
      </p>
      <FormError message={error} />
      {canEdit ? (
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? 'Saving…' : 'Save Autopilot settings'}
        </Button>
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
 * Autopilot in Settings: what it may and may not do, the owner's limits and the switch.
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
          Autopilot
          {status.data ? (
            <Badge variant={status.data.active ? 'default' : 'secondary'}>
              {status.data.active ? 'On' : 'Off'}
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
