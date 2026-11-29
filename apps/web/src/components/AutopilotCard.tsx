import { useState, type FormEvent } from 'react';
import type { AutopilotStatus } from '@adnest/shared';
import { toast } from 'sonner';
import { useCurrentUser } from '@/auth/AuthContext';
import { FormError } from '@/components/FormField';
import { DataState } from '@/components/states';
import { UpgradePrompt } from '@/components/UpgradePrompt';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAutopilot, useUpdateAutopilot } from '@/hooks/queries';
import { errorMessage } from '@/lib/format';
import { formatMoney, inputToMicros } from '@/lib/money';

const INPUT =
  'h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60';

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
    try {
      await save.mutateAsync({
        enabled,
        allow_budget_decrease: allowDecrease,
        allow_budget_increase: allowIncrease,
        max_decrease_pct: decrease,
        max_increase_pct: increase,
        max_daily_spend_micros: ceilingMicros,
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

      <p className="text-sm text-muted-foreground">
        Every automatic change is listed in Approvals → History, marked Autopilot, with the limit it
        was checked against. AdNest does not send email notifications yet.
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
 * Shown on every plan; without Autopilot in the plan it explains the feature with an
 * upgrade note. The API refuses turning it on without the plan, and checks the plan again
 * before every automatic change.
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
                  <UpgradePrompt capabilities={['AUTOPILOT']}>
                    AdNest can apply approved kinds of routine change by itself, such as small
                    budget cuts on products that are selling out, within limits you set.
                  </UpgradePrompt>
                  {data.settings.enabled ? (
                    <p className="text-sm text-muted-foreground">
                      Your Autopilot settings are kept, but Autopilot does nothing on your current
                      plan.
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
