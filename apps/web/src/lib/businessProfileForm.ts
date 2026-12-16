import {
  MICROS_PER_UNIT,
  updateBusinessProfileSchema,
  type BusinessProfile,
  type UpdateBusinessProfileInput,
} from '@adnest/shared';
import { inputToMicros } from '@/lib/money';

export const NOT_SET = 'not_set';

const MONEY_FIELDS = [
  'monthly_ad_budget_micros',
  'average_order_value_micros',
  'customer_lifetime_value_micros',
] as const;

/** The business questions as form text: money in units, lists one per line. */
export type BusinessProfileValues = {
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

export function toValues(profile: BusinessProfile): BusinessProfileValues {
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

type FieldErrors = Partial<Record<keyof BusinessProfileValues, string>>;

/** Form text to the API body, or the message for each field that cannot be sent. */
export function toUpdateBody(
  values: BusinessProfileValues,
): { ok: true; body: UpdateBusinessProfileInput } | { ok: false; errors: FieldErrors } {
  const money: Record<string, number | null> = {};
  for (const field of MONEY_FIELDS) {
    const micros = inputToMicros(values[field]);
    if (Number.isNaN(micros)) {
      return { ok: false, errors: { [field]: 'Enter an amount like 1500 or 1500.50' } };
    }
    money[field] = micros;
  }
  const margin = values.gross_margin_pct.trim();
  const parsed = updateBusinessProfileSchema.safeParse({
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
  });
  if (parsed.success) return { ok: true, body: parsed.data };
  const errors: FieldErrors = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0];
    if (typeof field === 'string' && field in values) {
      errors[field as keyof BusinessProfileValues] = issue.message;
    }
  }
  return { ok: false, errors };
}
