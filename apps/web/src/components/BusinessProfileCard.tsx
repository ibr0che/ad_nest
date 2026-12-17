import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import {
  BUDGET_CURRENCIES,
  type BusinessGoal,
  type BusinessProfileField,
  type BusinessProfileResponse,
  type BusinessType,
} from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { Detail } from '@/components/Detail';
import { FoldSection, MoreInfo } from '@/components/Fold';
import { FormError, FormField } from '@/components/FormField';
import { useSavedNote } from '@/components/SavedNote';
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
import {
  NOT_SET,
  toUpdateBody,
  toValues,
  type BusinessProfileValues,
} from '@/lib/businessProfileForm';
import { formatMoney } from '@/lib/money';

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

/** The answers shown under "More about your business (optional)". */
const OPTIONAL_FIELDS: (keyof BusinessProfileValues)[] = [
  'industry',
  'target_customer',
  'conversion_definition',
  'locations_served',
  'average_order_value_micros',
  'gross_margin_pct',
  'customer_lifetime_value_micros',
  'seasonality',
  'competitors',
];

/** A multi-line text field styled like the other inputs. */
export function TextArea({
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

export function ChoiceField<T extends string>({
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
  const count = missing.length;
  return (
    <MoreInfo
      label={`${count} ${count === 1 ? 'answer' : 'answers'} would improve AdNest’s advice`}
    >
      <ul className="space-y-1">
        {missing.map(({ field, why }) => (
          <li key={field}>
            <span className="font-medium text-foreground">{FIELD_LABELS[field]}</span> — {why}
          </li>
        ))}
      </ul>
    </MoreInfo>
  );
}

function ProfileForm({ data }: { data: BusinessProfileResponse }) {
  const save = useUpdateBusinessProfile();
  const savedNote = useSavedNote();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<BusinessProfileValues>({ defaultValues: toValues(data.profile) });
  const { errors } = form.formState;
  const store = data.from_store;
  const readWebsite = useReadBusinessWebsite();
  const savedWebsite = data.profile.website;
  // The button reads the saved address, so an edited one must be saved first.
  const typedWebsite = useWatch({ control: form.control, name: 'website' });
  const websiteEdited = typedWebsite.trim() !== (savedWebsite ?? '');
  const [moreOpen, setMoreOpen] = useState(false);
  // An error on a folded field opens the fold, so the person sees what to fix.
  const moreHasError = OPTIONAL_FIELDS.some((field) => errors[field]);
  // After a refused save, bring the first field to fix into view (the fold has opened by then).
  const formRef = useRef<HTMLFormElement>(null);
  const [refusals, setRefusals] = useState(0);
  useEffect(() => {
    if (!refusals) return;
    const field = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    field?.scrollIntoView?.({ block: 'center' });
    field?.focus({ preventScroll: true });
  }, [refusals]);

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
    const result = toUpdateBody(values);
    if (!result.ok) {
      for (const [field, message] of Object.entries(result.errors)) {
        form.setError(field as keyof BusinessProfileValues, { message });
      }
      setRefusals((n) => n + 1);
      return;
    }
    try {
      const saved = await save.mutateAsync(result.body);
      form.reset(toValues(saved.profile));
      savedNote.flash('Business profile saved');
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
    <form ref={formRef} onSubmit={onSubmit} noValidate className="@container space-y-5">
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
        {/* Settings' search goes straight here. */}
        <div id="monthly-ad-budget">
          <FormField
            label="Monthly ad budget"
            inputMode="decimal"
            error={errors.monthly_ad_budget_micros?.message}
            {...form.register('monthly_ad_budget_micros')}
          />
        </div>
      </div>

      <FoldSection
        title="More about your business (optional)"
        open={moreOpen || moreHasError}
        onToggle={setMoreOpen}
      >
        <div className="@container space-y-5">
          <div className="grid gap-4 @lg:grid-cols-2">
            <FormField
              label="Industry"
              placeholder="Roofing, skincare…"
              error={errors.industry?.message}
              {...form.register('industry')}
            />
          </div>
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
                  Your store’s costs show {store.gross_margin_pct}% over the last 30 days; leave
                  this empty to use it.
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
        </div>
      </FoldSection>

      <FormError message={formError} />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          className="press w-full @lg:w-auto"
          disabled={form.formState.isSubmitting}
        >
          {form.formState.isSubmitting ? 'Saving…' : 'Save business profile'}
        </Button>
        {savedNote.note}
      </div>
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
