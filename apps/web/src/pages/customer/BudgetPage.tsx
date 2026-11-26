import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { BUDGET_CURRENCIES, type BudgetSettings } from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { Detail } from '@/components/Detail';
import { FormError, FormField } from '@/components/FormField';
import { GrowBar } from '@/components/glass/GrowBar';
import { PageHeader } from '@/components/PageHeader';
import { DataState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useBudget, useCampaigns, useUpdateBudget } from '@/hooks/queries';
import { budgetFormSchema, type BudgetFormValues } from '@/lib/formSchemas';
import { errorMessage, formatDateTime } from '@/lib/format';
import { formatMoney, inputToMicros, microsToInput } from '@/lib/money';

const ALERT_PRESETS = [50, 75, 90, 100];

const toFormValues = (settings: BudgetSettings): BudgetFormValues => ({
  currency: settings.currency,
  monthlyBudget: microsToInput(settings.monthly_budget_micros),
  dailyCap: microsToInput(settings.daily_cap_micros),
  alertThresholds: settings.alert_thresholds,
});

function LastUpdated({ settings }: { settings: BudgetSettings }) {
  if (!settings.updated_at) return null;
  return (
    <p className="text-xs text-muted-foreground">
      Last changed {formatDateTime(settings.updated_at)}
    </p>
  );
}

function BudgetForm({ settings }: { settings: BudgetSettings }) {
  const update = useUpdateBudget();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<BudgetFormValues>({
    resolver: zodResolver(budgetFormSchema),
    defaultValues: toFormValues(settings),
  });
  const hasMonthlyBudget = useWatch({ control: form.control, name: 'monthlyBudget' }).trim() !== '';
  // Levels saved through the API that are not one of the presets still get a checkbox.
  const alertOptions = [...new Set([...ALERT_PRESETS, ...settings.alert_thresholds])].sort(
    (a, b) => a - b,
  );

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    const monthly = inputToMicros(values.monthlyBudget);
    try {
      const saved = await update.mutateAsync({
        currency: values.currency,
        monthly_budget_micros: monthly,
        daily_cap_micros: inputToMicros(values.dailyCap),
        // Alerts are percentages of the monthly budget, so they go when it does.
        alert_thresholds: monthly === null ? [] : values.alertThresholds,
      });
      form.reset(toFormValues(saved));
      toast.success('Budget saved');
    } catch (error) {
      setFormError(errorMessage(error));
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      <div className="space-y-2">
        <Label id="budget-currency-label">Currency</Label>
        <Controller
          control={form.control}
          name="currency"
          render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger className="w-32" aria-labelledby="budget-currency-label">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BUDGET_CURRENCIES.map((currency) => (
                  <SelectItem key={currency} value={currency}>
                    {currency}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Monthly budget"
          inputMode="decimal"
          autoComplete="off"
          placeholder="No limit"
          error={form.formState.errors.monthlyBudget?.message}
          {...form.register('monthlyBudget')}
        />
        <FormField
          label="Daily cap"
          inputMode="decimal"
          autoComplete="off"
          placeholder="No limit"
          error={form.formState.errors.dailyCap?.message}
          {...form.register('dailyCap')}
        />
      </div>

      <Controller
        control={form.control}
        name="alertThresholds"
        render={({ field }) => (
          <fieldset disabled={!hasMonthlyBudget} className="space-y-2 disabled:opacity-60">
            <legend className="text-sm font-medium">Alert levels</legend>
            <p className="text-sm text-muted-foreground">
              {hasMonthlyBudget
                ? 'Flag when spending reaches these shares of the monthly budget.'
                : 'Set a monthly budget to choose alert levels.'}
            </p>
            <div className="flex flex-wrap gap-x-6 gap-y-2 pt-1">
              {alertOptions.map((level) => (
                <label key={level} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={field.value.includes(level)}
                    onChange={(event) =>
                      field.onChange(
                        event.target.checked
                          ? [...field.value, level]
                          : field.value.filter((value) => value !== level),
                      )
                    }
                  />
                  {level}%
                </label>
              ))}
            </div>
          </fieldset>
        )}
      />

      <FormError message={formError} />
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting ? 'Saving…' : 'Save budget'}
        </Button>
        <LastUpdated settings={settings} />
      </div>
    </form>
  );
}

function BudgetSummary({ settings }: { settings: BudgetSettings }) {
  const money = (micros: number | null) =>
    micros === null ? 'No limit' : formatMoney(micros, settings.currency);
  return (
    <div className="space-y-4">
      <dl className="divide-y">
        <Detail label="Currency">{settings.currency}</Detail>
        <Detail label="Monthly budget">{money(settings.monthly_budget_micros)}</Detail>
        <Detail label="Daily cap">{money(settings.daily_cap_micros)}</Detail>
        <Detail label="Alert levels">
          {settings.alert_thresholds.length
            ? settings.alert_thresholds.map((level) => `${level}%`).join(', ')
            : 'None'}
        </Detail>
      </dl>
      <p className="text-sm text-muted-foreground">
        Only an owner of your organization can change the budget.
      </p>
      <LastUpdated settings={settings} />
    </div>
  );
}

function MonthToDateMeter({ settings }: { settings: BudgetSettings }) {
  const campaigns = useCampaigns({ limit: 200, offset: 0 });
  if (!campaigns.data || settings.monthly_budget_micros === null) return null;
  const spend = campaigns.data.data
    .filter((c) => c.status !== 'removed')
    .reduce((sum, c) => sum + c.spend_month_micros, 0);
  const ratio = Math.min(1, spend / settings.monthly_budget_micros);
  return (
    <Card className="mb-4 max-w-2xl p-5">
      <CardHeader className="px-0 pt-0">
        <CardTitle>Month to date</CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        <GrowBar
          percent={ratio * 100}
          className={ratio >= 0.9 ? 'bg-destructive' : 'bg-chart-2'}
          trackClassName="h-2.5"
        />
        <p className="mt-2 text-xs text-muted-foreground">
          <strong className="font-medium text-foreground">
            {formatMoney(spend, settings.currency)}
          </strong>{' '}
          of {formatMoney(settings.monthly_budget_micros, settings.currency)} spent
        </p>
      </CardContent>
    </Card>
  );
}

export function BudgetPage() {
  const { user } = useCurrentUser();
  const budget = useBudget();

  return (
    <>
      <PageHeader title="Budget" description="How much your organization is willing to spend." />
      {budget.data ? <MonthToDateMeter settings={budget.data} /> : null}
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>Spending limits</CardTitle>
          <CardDescription>
            No ad account is connected yet, so these limits are saved but not applied to any
            spending.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DataState query={budget} loadingRows={3}>
            {(settings) =>
              user.org_role === 'owner' ? (
                // Keyed by the last change, so a change made elsewhere refills the form
                // instead of being silently overwritten by stale values.
                <BudgetForm key={settings.updated_at ?? 'unset'} settings={settings} />
              ) : (
                <BudgetSummary settings={settings} />
              )
            }
          </DataState>
        </CardContent>
      </Card>
    </>
  );
}
