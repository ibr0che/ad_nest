import { describe, expect, it } from 'vitest';
import type { BusinessProfile } from '@adnest/shared';
import { NOT_SET, toUpdateBody, toValues } from '@/lib/businessProfileForm';

const empty = {
  business_type: null,
  industry: null,
  website: null,
  offering: null,
  target_customer: null,
  primary_goal: null,
  conversion_definition: null,
  locations_served: [],
  currency: 'USD',
  monthly_ad_budget_micros: null,
  average_order_value_micros: null,
  gross_margin_pct: null,
  customer_lifetime_value_micros: null,
  seasonality: null,
  competitors: [],
} as unknown as BusinessProfile;

const blank = () => toValues(empty);

describe('businessProfileForm', () => {
  it('maps nulls to empty text and NOT_SET', () => {
    const values = blank();
    expect(values.business_type).toBe(NOT_SET);
    expect(values.primary_goal).toBe(NOT_SET);
    expect(values.industry).toBe('');
    expect(values.gross_margin_pct).toBe('');
  });

  it('shows money as units and joins lists by newline', () => {
    const values = toValues({
      ...empty,
      monthly_ad_budget_micros: 1500000000,
      locations_served: ['A', 'B'],
      competitors: ['X', 'Y'],
    });
    expect(values.monthly_ad_budget_micros).toBe('1500');
    expect(values.locations_served).toBe('A\nB');
    expect(values.competitors).toBe('X\nY');
  });

  it('builds the update body', () => {
    const result = toUpdateBody({
      ...blank(),
      monthly_ad_budget_micros: '1500.50',
      locations_served: 'A\n\n B ',
      gross_margin_pct: '40',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.body.business_type).toBeNull();
    expect(result.body.monthly_ad_budget_micros).toBe(1500500000);
    expect(result.body.locations_served).toEqual(['A', 'B']);
    expect(result.body.gross_margin_pct).toBe(40);
  });

  it('turns an empty margin into null', () => {
    const result = toUpdateBody(blank());
    expect(result.ok && result.body.gross_margin_pct).toBeNull();
  });

  it('reports a bad amount on its field', () => {
    const result = toUpdateBody({ ...blank(), monthly_ad_budget_micros: 'abc' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.monthly_ad_budget_micros).toBe('Enter an amount like 1500 or 1500.50');
  });

  it('reports schema errors on their field', () => {
    const result = toUpdateBody({ ...blank(), website: 'example.com' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.website).toBe('Start the address with https://');
  });
});
