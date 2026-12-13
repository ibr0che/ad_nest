import { currencyMinorDigits, MICROS_PER_CENT, MICROS_PER_UNIT } from '@adnest/shared';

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

/** One formatter per currency: building one is slow, and this runs for every table cell. */
const moneyFormats = new Map<string, Intl.NumberFormat>();

/** "$1,500.00" */
const compactFormats = new Map<string, Intl.NumberFormat>();
/** A short amount for a graph's scale: "$50", "$1.5K". */
export function formatMoneyCompact(micros: number, currency: string): string {
  let format = compactFormats.get(currency);
  if (!format) {
    format = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      notation: 'compact',
      maximumFractionDigits: 2,
    });
    compactFormats.set(currency, format);
  }
  return format.format(micros / MICROS_PER_UNIT);
}

/** An amount as Stripe gives it, in the currency's smallest unit (cents, yen). */
export const formatMinor = (minor: number, currency: string): string =>
  formatMoney((minor / 10 ** currencyMinorDigits(currency)) * MICROS_PER_UNIT, currency);

export function formatMoney(micros: number, currency: string): string {
  let format = moneyFormats.get(currency);
  if (!format) {
    format = new Intl.NumberFormat(undefined, { style: 'currency', currency });
    moneyFormats.set(currency, format);
  }
  return format.format(micros / MICROS_PER_UNIT);
}
