import { useId, useState, type ReactNode } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import {
  BUDGET_CURRENCIES,
  MICROS_PER_UNIT,
  updateBusinessProfileSchema,
  type BusinessGoal,
  type BusinessProfile,
  type BusinessProfileField,
  type BusinessProfileResponse,
  type BusinessType,
} from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { Detail } from '@/components/Detail';
import { FormError, FormField } from '@/components/FormField';
import { DataState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  useBusinessProfile,
  useReadBusinessWebsite,
  useUpdateBusinessProfile,
} from '@/hooks/queries';
import { errorMessage, formatDate } from '@/lib/format';
import { formatMoney, inputToMicros } from '@/lib/money';

export const BUSINESS_TYPE_LABELS: Record<BusinessType, string> = {
  online_store: 'Online store',
  local_service: 'Local service business',
  lead_generation: 'Gets enquiries or leads',
  saas: 'Software or app sold by subscription',
  other: 'Something else',
};

export const GOAL_LABELS: Record<BusinessGoal, string> = {
  online_sales: 'Online sales',
  leads: 'Enquiries or leads',
  phone_calls: 'Phone calls',
  store_visits: 'Visits to a shop or office',
  brand_awareness: 'Getting known',
};

const FIELD_LABELS: Record<BusinessProfileField, string> = {
  business_type: 'What kind of business it is',
  offering: 'What you sell',
  primary_goal: 'Your main goal',
  conversion_definition: 'What counts as a result',
  locations_served: 'Where you sell or serve',
  monthly_ad_budget_micros: 'Monthly ad budget',
  average_order_value_micros: 'Average order value',
  gross_margin_pct: 'Share kept after cost of goods',
};

const NOT_SET = 'not_set';
const MONEY_FIELDS = [
  'monthly_ad_budget_micros',
  'average_order_value_micros',
  'customer_lifetime_value_micros',
] as const;

type Values = {
  business_type: string;
  industry: string;
  website: string;
  offering: string;
  target_customer: string;
  primary_goal: string;
  conversion_definition: string;
  locations_served: string;
  currency: string;
  monthly_ad_budget_micros: string;
  average_order_value_micros: string;
  gross_margin_pct: string;
  customer_lifetime_value_micros: string;
  seasonality: string;
  competitors: string;
};

const moneyText = (micros: number | null) =>
  micros === null ? '' : (micros / MICROS_PER_UNIT).toFixed(2).replace(/\.00$/, '');
const lines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

function toValues(profile: BusinessProfile): Values {
  return {
    business_type: profile.business_type ?? NOT_SET,
    industry: profile.industry ?? '',
    website: profile.website ?? '',
    offering: profile.offering ?? '',
    target_customer: profile.target_customer ?? '',
    primary_goal: profile.primary_goal ?? NOT_SET,
    conversion_definition: profile.conversion_definition ?? '',
    locations_served: profile.locations_served.join('\n'),
    currency: profile.currency,
    monthly_ad_budget_micros: moneyText(profile.monthly_ad_budget_micros),
    average_order_value_micros: moneyText(profile.average_order_value_micros),
    gross_margin_pct: profile.gross_margin_pct === null ? '' : String(profile.gross_margin_pct),
    customer_lifetime_value_micros: moneyText(profile.customer_lifetime_value_micros),
    seasonality: profile.seasonality ?? '',
    competitors: profile.competitors.join('\n'),
  };
}

/** A multi-line text field styled like the other inputs. */
function TextArea({
  label,
  error,
  hint,
  ...props
}: { label: string; error?: string; hint?: ReactNode } & React.ComponentProps<'textarea'>) {
  const id = useId();
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <textarea
        id={id}
        rows={3}
        aria-invalid={error ? true : undefined}
        className="w-full min-w-0 rounded-lg border border-input bg-card px-3 py-1.5 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive md:text-sm"
        {...props}
      />
      {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

function ChoiceField<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Record<T, string>;
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{label}</p>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="w-full" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NOT_SET}>Not answered</SelectItem>
          {(Object.entries(options) as [T, string][]).map(([key, text]) => (
            <SelectItem key={key} value={key}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function MissingList({ missing }: { missing: BusinessProfileResponse['missing'] }) {
  if (missing.length === 0) return null;
  return (
    <div className="rounded-lg border bg-muted/40 p-3 text-sm">
      <p className="font-medium">AdNest would advise better knowing:</p>
      <ul className="mt-2 space-y-1">
        {missing.map(({ field, why }) => (
          <li key={field}>
            <span className="font-medium">{FIELD_LABELS[field]}</span>
            <span className="text-muted-foreground"> — {why}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ProfileForm({ data }: { data: BusinessProfileResponse }) {
  const save = useUpdateBusinessProfile();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<Values>({ defaultValues: toValues(data.profile) });
  const { errors } = form.formState;
  const store = data.from_store;
  const readWebsite = useReadBusinessWebsite();
  const savedWebsite = data.profile.website;
  // The button reads the saved address, so an edited one must be saved first.
  const typedWebsite = useWatch({ control: form.control, name: 'website' });
  const websiteEdited = typedWebsite.trim() !== (savedWebsite ?? '');

  async function onReadWebsite() {
    setFormError(null);
    try {
      await readWebsite.mutateAsync();
      toast.success('Website read');
    } catch (error) {
      setFormError(errorMessage(error));
    }
  }

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    form.clearErrors();
    const money: Record<string, number | null> = {};
    for (const field of MONEY_FIELDS) {
      const micros = inputToMicros(values[field]);
      if (Number.isNaN(micros)) {
        form.setError(field, { message: 'Enter an amount like 1500 or 1500.50' });
        return;
      }
      money[field] = micros;
    }
    const margin = values.gross_margin_pct.trim();
    const body = {
      business_type: values.business_type === NOT_SET ? null : values.business_type,
      industry: values.industry,
      website: values.website,
      offering: values.offering,
      target_customer: values.target_customer,
      primary_goal: values.primary_goal === NOT_SET ? null : values.primary_goal,
      conversion_definition: values.conversion_definition,
      locations_served: lines(values.locations_served),
      currency: values.currency,
      ...money,
      gross_margin_pct: margin === '' ? null : Number(margin),
      seasonality: values.seasonality,
      competitors: lines(values.competitors),
    };
    const parsed = updateBusinessProfileSchema.safeParse(body);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (typeof field === 'string' && field in values) {
          form.setError(field as keyof Values, { message: issue.message });
        }
      }
      return;
    }
    try {
      const saved = await save.mutateAsync(parsed.data);
      form.reset(toValues(saved.profile));
      toast.success('Business profile saved');
    } catch (error) {
      setFormError(errorMessage(error));
    }
  });

  const storeHint = (micros: number | null | undefined) =>
    store && micros != null && store.currency
      ? `Your store shows ${formatMoney(micros, store.currency)} over the last 30 days; leave this empty to use it.`
      : null;

  return (
    // Two columns only when the form itself is wide enough (32rem), however wide the screen:
    // in Settings the section navigation takes part of a tablet's width.
    <form onSubmit={onSubmit} noValidate className="@container space-y-5">
      <MissingList missing={data.missing} />

      <div className="grid gap-4 @lg:grid-cols-2">
        <Controller
          control={form.control}
          name="business_type"
          render={({ field }) => (
            <ChoiceField
              label="Kind of business"
              value={field.value}
              onChange={field.onChange}
              options={BUSINESS_TYPE_LABELS}
            />
          )}
        />
        <Controller
          control={form.control}
          name="primary_goal"
          render={({ field }) => (
            <ChoiceField
              label="Main goal"
              value={field.value}
              onChange={field.onChange}
              options={GOAL_LABELS}
            />
          )}
        />
        <FormField
          label="Industry"
          placeholder="Roofing, skincare…"
          error={errors.industry?.message}
          {...form.register('industry')}
        />
        <div className="space-y-2">
          <FormField
            label="Website"
            placeholder="https://"
            inputMode="url"
            error={errors.website?.message}
            {...form.register('website')}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!savedWebsite || websiteEdited || readWebsite.isPending}
              onClick={onReadWebsite}
            >
              {readWebsite.isPending
                ? 'Reading…'
                : data.profile.website_read_at
                  ? 'Read again'
                  : 'Read my website'}
            </Button>
            <p className="text-sm text-muted-foreground">
              {websiteEdited
                ? 'Save the new address first.'
                : data.profile.website_read_at
                  ? `Read ${formatDate(data.profile.website_read_at)}. The AI uses what it says.`
                  : 'AdNest reads this one page, once, so it knows your business.'}
            </p>
          </div>
        </div>
      </div>

      <TextArea
        label="What you sell"
        hint={
          store ? 'Your store’s products are already known; add anything they do not say.' : null
        }
        error={errors.offering?.message}
        {...form.register('offering')}
      />
      <TextArea
        label="Who your customers are"
        error={errors.target_customer?.message}
        {...form.register('target_customer')}
      />
      <FormField
        label="What counts as a result (a sale, a call over a minute, a form sent…)"
        error={errors.conversion_definition?.message}
        {...form.register('conversion_definition')}
      />
      <TextArea
        label="Where you sell or serve (one place per line)"
        placeholder={'123 Example Street, Anytown\nUnited States'}
        error={errors.locations_served?.message}
        {...form.register('locations_served')}
      />

      <div className="grid gap-4 @lg:grid-cols-2">
        <Controller
          control={form.control}
          name="currency"
          render={({ field }) => (
            <div className="space-y-2">
              <p className="text-sm font-medium">Currency</p>
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger className="w-full @lg:w-32" aria-label="Currency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {BUDGET_CURRENCIES.map((code) => (
                    <SelectItem key={code} value={code}>
                      {code}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        />
        <FormField
          label="Monthly ad budget"
          inputMode="decimal"
          error={errors.monthly_ad_budget_micros?.message}
          {...form.register('monthly_ad_budget_micros')}
        />
        <div className="space-y-1">
          <FormField
            label="Average order value"
            inputMode="decimal"
            error={errors.average_order_value_micros?.message}
            {...form.register('average_order_value_micros')}
          />
          {storeHint(store?.average_order_value_micros) ? (
            <p className="text-sm text-muted-foreground">
              {storeHint(store?.average_order_value_micros)}
            </p>
          ) : null}
        </div>
        <div className="space-y-1">
          <FormField
            label="Share kept after cost of goods (%)"
            inputMode="numeric"
            error={errors.gross_margin_pct?.message}
            {...form.register('gross_margin_pct')}
          />
          {store?.gross_margin_pct != null ? (
            <p className="text-sm text-muted-foreground">
              Your store’s costs show {store.gross_margin_pct}% over the last 30 days; leave this
              empty to use it.
            </p>
          ) : null}
        </div>
        <FormField
          label="What a customer is worth over time"
          inputMode="decimal"
          error={errors.customer_lifetime_value_micros?.message}
          {...form.register('customer_lifetime_value_micros')}
        />
      </div>

      <TextArea
        label="Busy and quiet times of year"
        rows={2}
        error={errors.seasonality?.message}
        {...form.register('seasonality')}
      />
      <TextArea
        label="Competitors (one per line)"
        rows={2}
        error={errors.competitors?.message}
        {...form.register('competitors')}
      />

      <FormError message={formError} />
      <Button type="submit" className="w-full @lg:w-auto" disabled={form.formState.isSubmitting}>
        {form.formState.isSubmitting ? 'Saving…' : 'Save business profile'}
      </Button>
    </form>
  );
}

function ProfileSummary({ data }: { data: BusinessProfileResponse }) {
  const { profile } = data;
  const money = (micros: number | null) =>
    micros === null ? 'Not answered' : formatMoney(micros, profile.currency);
  return (
    <>
      <dl className="divide-y">
        <Detail label="Kind of business">
          {profile.business_type ? BUSINESS_TYPE_LABELS[profile.business_type] : 'Not answered'}
        </Detail>
        <Detail label="Main goal">
          {profile.primary_goal ? GOAL_LABELS[profile.primary_goal] : 'Not answered'}
        </Detail>
        <Detail label="Where you sell or serve">
          {profile.locations_served.join(', ') || 'Not answered'}
        </Detail>
        <Detail label="Monthly ad budget">{money(profile.monthly_ad_budget_micros)}</Detail>
      </dl>
      <p className="mt-3 text-sm text-muted-foreground">
        Only an owner of your organization can change the business profile.
      </p>
    </>
  );
}

/** What the owner tells AdNest about the business; the AI uses it for its advice. */
export function BusinessProfileCard() {
  const { user } = useCurrentUser();
  const query = useBusinessProfile();
  const isOwner = user.org_role === 'owner';
  return (
    <Card>
      <CardHeader>
        <CardTitle>Business</CardTitle>
      </CardHeader>
      <CardContent>
        <DataState query={query} loadingRows={4}>
          {(data) =>
            isOwner ? (
              // A new key resets the form when a save elsewhere changes the profile.
              <ProfileForm key={data.profile.updated_at ?? 'new'} data={data} />
            ) : (
              <ProfileSummary data={data} />
            )
          }
        </DataState>
      </CardContent>
    </Card>
  );
}
