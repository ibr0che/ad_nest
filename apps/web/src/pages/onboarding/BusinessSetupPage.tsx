import { useState, type ComponentProps, type ReactNode } from 'react';
import { Controller, useForm, useWatch, type Control } from 'react-hook-form';
import { Link, Navigate, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { BUDGET_CURRENCIES, type BusinessProfileResponse } from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { needsBusinessSetup } from '@/auth/RequireBusinessSetup';
import { ShellHeader } from '@/components/AppShell';
import {
  BUSINESS_TYPE_LABELS,
  ChoiceField,
  GOAL_LABELS,
  TextArea,
} from '@/components/BusinessProfileCard';
import { FormError, FormField } from '@/components/FormField';
import { DataState } from '@/components/states';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  useBusinessProfile,
  useCompleteBusinessSetup,
  useReadBusinessWebsite,
  useUpdateBusinessProfile,
} from '@/hooks/queries';
import {
  NOT_SET,
  toUpdateBody,
  toValues,
  type BusinessProfileValues,
} from '@/lib/businessProfileForm';
import { errorMessage, formatDate } from '@/lib/format';
import { formatMoney } from '@/lib/money';

type Field = keyof BusinessProfileValues;

/** The tutorial's steps, in order: one screen each. */
export const STEPS: { title: string; fields: Field[] }[] = [
  { title: 'What kind of business is it?', fields: ['business_type', 'industry'] },
  { title: 'Your website', fields: ['website'] },
  { title: 'What you sell, and to whom', fields: ['offering', 'target_customer'] },
  { title: 'What you want from your ads', fields: ['primary_goal', 'conversion_definition'] },
  { title: 'Where you sell or serve', fields: ['locations_served'] },
  {
    title: 'The money side',
    fields: [
      'currency',
      'monthly_ad_budget_micros',
      'average_order_value_micros',
      'gross_margin_pct',
      'customer_lifetime_value_micros',
    ],
  },
  { title: 'Busy times and competitors', fields: ['seasonality', 'competitors'] },
];

/** The first step with nothing saved (currency always has a value, so it does not count). */
function firstOpenStep(values: BusinessProfileValues): number {
  const open = STEPS.findIndex(({ fields }) =>
    fields.every((field) => field === 'currency' || ['', NOT_SET].includes(values[field])),
  );
  return open === -1 ? STEPS.length - 1 : open;
}

/** The kinds of business and goals, as a dropdown that also offers "Not answered". */
function Choice({
  control,
  name,
  label,
  options,
}: {
  control: Control<BusinessProfileValues>;
  name: 'business_type' | 'primary_goal';
  label: string;
  options: Record<string, string>;
}) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <ChoiceField
          label={label}
          value={field.value}
          onChange={field.onChange}
          options={options}
        />
      )}
    />
  );
}

function Wizard({ data }: { data: BusinessProfileResponse }) {
  const navigate = useNavigate();
  const update = useUpdateBusinessProfile();
  const complete = useCompleteBusinessSetup();
  const readWebsite = useReadBusinessWebsite();
  const form = useForm<BusinessProfileValues>({ defaultValues: toValues(data.profile) });
  const [index, setIndex] = useState(() => firstOpenStep(toValues(data.profile)));
  const [skippedAny, setSkippedAny] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const typedWebsite = useWatch({ control: form.control, name: 'website' });
  const { errors } = form.formState;
  const step = STEPS[index]!;
  const last = index === STEPS.length - 1;
  const busy = update.isPending || complete.isPending;
  const store = data.from_store;

  /** Saves the whole form (the API replaces every answer), so earlier steps are kept. */
  async function save(): Promise<boolean> {
    setFormError(null);
    form.clearErrors();
    const result = toUpdateBody(form.getValues());
    if (!result.ok) {
      // A step left with Back can hold a wrong answer: go to it and show what to fix.
      const at = STEPS.findIndex(({ fields }) => fields.some((field) => result.errors[field]));
      if (at !== -1) setIndex(at);
      for (const [field, message] of Object.entries(result.errors)) {
        form.setError(field as Field, { message });
      }
      return false;
    }
    try {
      const saved = await update.mutateAsync(result.body);
      form.reset(toValues(saved.profile));
      return true;
    } catch (error) {
      setFormError(errorMessage(error));
      return false;
    }
  }

  async function finish(skipped: boolean) {
    try {
      await complete.mutateAsync();
    } catch (error) {
      setFormError(errorMessage(error));
      return;
    }
    toast.success(
      skipped
        ? 'All set. Fill in the skipped steps any time in Settings → Business.'
        : 'All set. Change your answers any time in Settings → Business.',
    );
    void navigate('/app', { replace: true });
  }

  async function onNext() {
    if (!(await save())) return;
    if (last) await finish(skippedAny);
    else setIndex(index + 1);
  }

  async function onSkip() {
    for (const field of step.fields) form.resetField(field);
    setSkippedAny(true);
    setFormError(null);
    if (!last) setIndex(index + 1);
    else if (await save()) await finish(true);
  }

  async function onReadWebsite() {
    setFormError(null);
    try {
      await readWebsite.mutateAsync();
      toast.success('Website read');
    } catch (error) {
      setFormError(errorMessage(error));
    }
  }

  const text = (field: Field, label: string, props: ComponentProps<'input'> = {}) => (
    <FormField {...props} label={label} error={errors[field]?.message} {...form.register(field)} />
  );
  const area = (field: Field, label: string, placeholder?: string) => (
    <TextArea
      label={label}
      placeholder={placeholder}
      error={errors[field]?.message}
      {...form.register(field)}
    />
  );
  const hint = (words: string | null) =>
    words ? <p className="-mt-2 text-sm text-muted-foreground">{words}</p> : null;

  const savedWebsite = data.profile.website;
  const screens: ReactNode[] = [
    <>
      <Choice
        control={form.control}
        name="business_type"
        label="Kind of business"
        options={BUSINESS_TYPE_LABELS}
      />
      {text('industry', 'Industry', { placeholder: 'Roofing, skincare…' })}
    </>,
    <>
      {text('website', 'Website', { placeholder: 'https://', inputMode: 'url' })}
      {/* The button reads the saved address, so a new one is saved (Next) first. */}
      {savedWebsite && typedWebsite.trim() === savedWebsite ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={readWebsite.isPending}
            onClick={onReadWebsite}
          >
            {readWebsite.isPending ? 'Reading…' : 'Read my website'}
          </Button>
          <p className="text-sm text-muted-foreground">
            {data.profile.website_read_at
              ? `Read ${formatDate(data.profile.website_read_at)}.`
              : 'AdNest reads this one page, once, so it knows your business.'}
          </p>
        </div>
      ) : null}
    </>,
    <>
      {area('offering', 'What you sell')}
      {area('target_customer', 'Who your customers are')}
    </>,
    <>
      <Choice control={form.control} name="primary_goal" label="Main goal" options={GOAL_LABELS} />
      {text(
        'conversion_definition',
        'What counts as a result (a sale, a call over a minute, a form sent…)',
      )}
    </>,
    area(
      'locations_served',
      'Where you sell or serve (one place per line)',
      '123 Example Street, Anytown\nUnited States',
    ),
    <>
      <Controller
        control={form.control}
        name="currency"
        render={({ field }) => (
          <div className="space-y-2">
            <p className="text-sm font-medium">Currency</p>
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger className="w-full" aria-label="Currency">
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
      {text('monthly_ad_budget_micros', 'Monthly ad budget', { inputMode: 'decimal' })}
      {text('average_order_value_micros', 'Average order value', { inputMode: 'decimal' })}
      {hint(
        store?.currency && store.average_order_value_micros != null
          ? `Your store shows ${formatMoney(store.average_order_value_micros, store.currency)} over the last 30 days; leave this empty to use it.`
          : null,
      )}
      {text('gross_margin_pct', 'Share kept after cost of goods (%)', { inputMode: 'numeric' })}
      {hint(
        store?.gross_margin_pct != null
          ? `Your store’s costs show ${store.gross_margin_pct}% over the last 30 days; leave this empty to use it.`
          : null,
      )}
      {text('customer_lifetime_value_micros', 'What a customer is worth over time', {
        inputMode: 'decimal',
      })}
    </>,
    <>
      {area('seasonality', 'Busy and quiet times of year')}
      {area('competitors', 'Competitors (one per line)')}
    </>,
  ];

  return (
    <form
      noValidate
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        void onNext();
      }}
    >
      <div className="space-y-2">
        <p className="text-sm font-medium text-muted-foreground">
          Step {index + 1} of {STEPS.length}
        </p>
        <div
          role="progressbar"
          aria-label="Setup progress"
          aria-valuemin={1}
          aria-valuemax={STEPS.length}
          aria-valuenow={index + 1}
          className="h-2 overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full rounded-full bg-primary transition-[width]"
            style={{ width: `${((index + 1) / STEPS.length) * 100}%` }}
          />
        </div>
      </div>
      <h1 className="font-heading text-2xl font-semibold tracking-tight">{step.title}</h1>
      <div className="space-y-4">{screens[index]}</div>
      <FormError message={formError} />
      <div className="flex flex-wrap items-center gap-2">
        {index > 0 ? (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              setFormError(null);
              setIndex(index - 1);
            }}
          >
            Back
          </Button>
        ) : null}
        <Button type="button" variant="ghost" disabled={busy} onClick={() => void onSkip()}>
          Skip, doesn’t apply
        </Button>
        <Button type="submit" className="ml-auto" disabled={busy}>
          {busy ? 'Saving…' : last ? 'Finish' : 'Next'}
        </Button>
      </div>
    </form>
  );
}

function BusinessSetup() {
  const query = useBusinessProfile();
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <ShellHeader />
      <main className="mx-auto w-full max-w-xl flex-1 px-4 py-8 sm:py-12">
        <p className="mb-6 text-sm text-muted-foreground">
          A few questions about your business, so AdNest’s advice fits it. Skip any that do not
          apply; you can change every answer later in{' '}
          <Link to="/settings" className="font-medium text-foreground underline">
            Settings
          </Link>
          .
        </p>
        <DataState query={query} loadingRows={4}>
          {(data) => <Wizard data={data} />}
        </DataState>
      </main>
    </div>
  );
}

/** The business setup tutorial: owners whose organization has not finished it land here. */
export function BusinessSetupPage() {
  return needsBusinessSetup(useCurrentUser()) ? <BusinessSetup /> : <Navigate to="/app" replace />;
}
