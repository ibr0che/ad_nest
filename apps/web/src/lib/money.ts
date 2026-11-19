import { MICROS_PER_CENT, MICROS_PER_UNIT } from '@adnest/shared';

const AMOUNT_PATTERN = /^\d{1,12}(\.\d{1,2})?$/;

/**
 * Parses what someone typed ("1500", "1,500.50") into micros.
 * Returns null for an empty field and NaN for anything that is not a valid amount.
 * Works on the digits directly, so there is no floating-point rounding.
 */
export function inputToMicros(text: string): number | null {
  const cleaned = text.trim().replaceAll(',', '');
  if (cleaned === '') return null;
  if (!AMOUNT_PATTERN.test(cleaned)) return Number.NaN;
  const [whole = '0', fraction = ''] = cleaned.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return cents * MICROS_PER_CENT;
}

/** The value to put in an amount field: "1500.50", or "" when no limit is set. */
export function microsToInput(micros: number | null): string {
  if (micros === null) return '';
  const cents = Math.round(micros / MICROS_PER_CENT);
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

/** "$1,500.00" */
export function formatMoney(micros: number, currency: string): string {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(
    micros / MICROS_PER_UNIT,
  );
}
