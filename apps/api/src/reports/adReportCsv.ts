/**
 * Reads a performance report exported from Meta Ads Manager or TikTok Ads Manager (CSV).
 * Pure: no I/O. Every cell is plain text; nothing is evaluated.
 *
 * The column names below come from general knowledge of the two exports and have not been
 * checked against real files yet; unknown layouts are refused with a reason, never guessed.
 */
import {
  MAX_REPORT_ROWS,
  type AdReportPreview,
  type ReportPlatform,
  type ReportTotals,
} from '@adnest/shared';

/** One campaign's figures for one day. Null: the report had no column for it. */
export type ReportDay = {
  campaign_name: string;
  date: string;
  cost_micros: number;
  impressions: number | null;
  clicks: number | null;
  conversions: number | null;
  conversion_value_micros: number | null;
};

export type ParsedReport = Omit<AdReportPreview, 'platform'> & { rows: ReportDay[] };

export type ParseResult = { ok: true; report: ParsedReport } | { ok: false; problem: string };

const MAX_CAMPAIGN_NAME = 500;
const MAX_SPAN_DAYS = 366;
const MAX_SKIPPED_SHOWN = 20;

/** Header names, lower case, most preferred first. */
const COLUMNS = {
  campaign: ['campaign name', 'campaign', 'campaign_name'],
  day: ['day', 'date', 'by day', 'stat time day', 'stat_time_day'],
  starts: ['reporting starts'],
  ends: ['reporting ends'],
  cost: ['amount spent', 'cost', 'total cost', 'spend'],
  impressions: ['impressions'],
  clicks: ['link clicks', 'clicks (destination)', 'clicks (all)', 'clicks'],
  conversions: [
    'purchases',
    'website purchases',
    'conversions',
    'total conversions',
    'complete payment',
    'results',
  ],
  value: [
    'purchases conversion value',
    'website purchases conversion value',
    'purchase conversion value',
    'conversion value',
    'total purchase value',
    'purchase value',
    'total complete payment value',
  ],
  currency: ['currency'],
} as const;

type ColumnKey = keyof typeof COLUMNS;

/** Splits CSV text into rows of cells (RFC 4180 quoting; comma, semicolon or tab). */
export function parseCsv(text: string): { rows: string[][]; delimiter: string } {
  const body = text.replace(/^\uFEFF/, '');
  const firstLine = body.slice(0, body.search(/\r?\n|$/));
  const delimiter = [',', ';', '\t'].reduce((best, d) =>
    countOutsideQuotes(firstLine, d) > countOutsideQuotes(firstLine, best) ? d : best,
  );
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]!;
    if (quoted) {
      if (ch === '"') {
        if (body[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && body[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return { rows: rows.filter((r) => r.some((c) => c.trim() !== '')), delimiter };
}

function countOutsideQuotes(line: string, ch: string): number {
  let count = 0;
  let quoted = false;
  for (const c of line) {
    if (c === '"') quoted = !quoted;
    else if (c === ch && !quoted) count += 1;
  }
  return count;
}

/** "Amount spent (USD)" → { name: "amount spent", currency: "USD" }. */
export function readHeader(header: string): { name: string; currency: string | null } {
  const trimmed = header.trim().replace(/\s+/g, ' ');
  const match = /^(.*?)\s*\(([A-Z]{3})\)$/.exec(trimmed);
  if (match) return { name: match[1]!.toLowerCase(), currency: match[2]! };
  return { name: trimmed.toLowerCase(), currency: null };
}

/**
 * A number as written in a report, as a plain decimal string ("1234.5"), or null when the
 * text is not a number. Thousands separators and currency signs are removed; in a
 * semicolon-separated file the comma is the decimal mark.
 */
export function normalizeNumber(text: string, decimalComma: boolean): string | null {
  let s = text
    .trim()
    .replace(/[\s\u00a0\u202f]/g, '')
    .replace(/^[A-Z]{3}|[A-Z]{3}$/g, '')
    .replace(/[$€£¥₹%]/g, '');
  if (s === '') return null;
  if (decimalComma) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (s.includes(',') && s.includes('.')) {
    s =
      s.lastIndexOf(',') > s.lastIndexOf('.')
        ? s.replace(/\./g, '').replace(',', '.')
        : s.replace(/,/g, '');
  } else if (s.includes(',')) {
    if (/^-?\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, '');
    else if (/^-?\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
    else return null;
  }
  return /^-?\d+(\.\d+)?$/.test(s) ? s : null;
}

/** A plain decimal string as micros, rounded to the nearest micro. */
export function decimalToMicros(decimal: string): number {
  const negative = decimal.startsWith('-');
  const [whole = '0', fraction = ''] = decimal.replace('-', '').split('.');
  const padded = (fraction + '0000000').slice(0, 7);
  let micros = Number(whole) * 1_000_000 + Number(padded.slice(0, 6));
  if (Number(padded[6]) >= 5) micros += 1;
  return negative ? -micros : micros;
}

/** yyyy-mm-dd from "2026-11-03", "2026/11/03" or "2026-11-03 00:00:00"; null otherwise. */
export function readDate(text: string): string | null {
  const match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(text.trim());
  if (!match) return null;
  const [, y, m, d] = match;
  const iso = `${y}-${m!.padStart(2, '0')}-${d!.padStart(2, '0')}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
}

function findColumns(headers: Array<{ name: string }>): Partial<Record<ColumnKey, number>> {
  const found: Partial<Record<ColumnKey, number>> = {};
  for (const key of Object.keys(COLUMNS) as ColumnKey[]) {
    for (const alias of COLUMNS[key]) {
      const index = headers.findIndex((h) => h.name === alias);
      if (index >= 0) {
        found[key] = index;
        break;
      }
    }
  }
  return found;
}

const addDays = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Reads one report. `today` (yyyy-mm-dd) bounds the dates; `currency` is used only when the
 * report does not say its own.
 */
export function parseAdReport(input: {
  platform: ReportPlatform;
  csv: string;
  currency?: string | null;
  today: string;
}): ParseResult {
  const { rows, delimiter } = parseCsv(input.csv);
  const decimalComma = delimiter === ';';

  // Exports can start with a title line or two: the header is the first row naming both a
  // campaign column and a cost column.
  let headerIndex = -1;
  let columns: Partial<Record<ColumnKey, number>> = {};
  let headers: Array<{ name: string; currency: string | null; raw: string }> = [];
  for (let i = 0; i < Math.min(rows.length, 15); i += 1) {
    const candidate = rows[i]!.map((cell) => ({ ...readHeader(cell), raw: cell.trim() }));
    const found = findColumns(candidate);
    if (found.campaign !== undefined && found.cost !== undefined) {
      headerIndex = i;
      columns = found;
      headers = candidate;
      break;
    }
  }
  if (headerIndex < 0) {
    return {
      ok: false,
      problem:
        'AdNest could not find the campaign name and amount spent columns. Export the campaigns table with the campaign name and amount spent (cost) columns shown.',
    };
  }
  const daily = columns.day !== undefined;
  if (!daily && (columns.starts === undefined || columns.ends === undefined)) {
    return {
      ok: false,
      problem:
        'The report is not split by day. In the ads manager, break the report down by day before exporting.',
    };
  }

  const dataRows = rows.slice(headerIndex + 1);
  if (dataRows.length > MAX_REPORT_ROWS) {
    return {
      ok: false,
      problem: `The report has ${dataRows.length} rows; AdNest reads at most ${MAX_REPORT_ROWS} at a time. Export a shorter date range.`,
    };
  }

  // The currency: from the headers ("Amount spent (USD)"), a currency column, or the owner.
  const currencies = new Set<string>();
  for (const key of ['cost', 'value'] as const) {
    const index = columns[key];
    const code = index === undefined ? null : headers[index]!.currency;
    if (code) currencies.add(code);
  }
  if (columns.currency !== undefined) {
    for (const row of dataRows) {
      const code = (row[columns.currency] ?? '').trim().toUpperCase();
      if (/^[A-Z]{3}$/.test(code)) currencies.add(code);
    }
  }
  if (currencies.size > 1) {
    return {
      ok: false,
      problem: `The report mixes currencies (${[...currencies].join(', ')}). Export one ad account at a time.`,
    };
  }
  let currency = [...currencies][0] ?? null;
  if (currency && input.currency && input.currency !== currency) {
    return {
      ok: false,
      problem: `The report is in ${currency}, not ${input.currency}. Leave the currency to the report.`,
    };
  }
  currency ??= input.currency ?? null;
  if (!currency) {
    return {
      ok: false,
      problem:
        'The report does not say its currency. Choose the ad account’s currency and try again.',
    };
  }

  const latest = addDays(input.today, 1);
  const skipped: Array<{ line: number; reason: string }> = [];
  const byKey = new Map<string, ReportDay>();
  const count = (row: string[], key: ColumnKey): number | null | 'invalid' => {
    const index = columns[key];
    if (index === undefined) return null;
    const text = (row[index] ?? '').trim();
    if (text === '' || text === '-' || text === '—') return 0;
    const n = normalizeNumber(text, decimalComma);
    if (n === null || n.startsWith('-')) return 'invalid';
    return Math.round(Number(n));
  };
  const money = (row: string[], key: ColumnKey): number | null | 'invalid' => {
    const index = columns[key];
    if (index === undefined) return null;
    const text = (row[index] ?? '').trim();
    if (text === '' || text === '-' || text === '—') return 0;
    const n = normalizeNumber(text, decimalComma);
    if (n === null || n.startsWith('-')) return 'invalid';
    return decimalToMicros(n);
  };

  dataRows.forEach((row, i) => {
    const line = headerIndex + i + 2;
    const skip = (reason: string) => skipped.push({ line, reason });
    const name = (row[columns.campaign!] ?? '').trim();
    if (!name) return skip('no campaign name (a total line)');
    if (/^(total|results from|grand total)\b/i.test(name)) return skip('a total line');
    if (name.length > MAX_CAMPAIGN_NAME) return skip('campaign name too long');

    let date: string | null;
    if (daily) {
      date = readDate(row[columns.day!] ?? '');
      if (!date) return skip('the date is not in the form 2026-11-30');
    } else {
      const starts = readDate(row[columns.starts!] ?? '');
      const ends = readDate(row[columns.ends!] ?? '');
      if (!starts || !ends) return skip('the date is not in the form 2026-11-30');
      if (starts !== ends) return skip('the row covers more than one day');
      date = starts;
    }
    if (date > latest) return skip('the date is in the future');

    const cost = money(row, 'cost');
    const impressions = count(row, 'impressions');
    const clicks = count(row, 'clicks');
    const value = money(row, 'value');
    const conversionsText =
      columns.conversions === undefined ? null : (row[columns.conversions] ?? '').trim();
    let conversions: number | null | 'invalid' = null;
    if (conversionsText !== null) {
      if (conversionsText === '' || conversionsText === '-' || conversionsText === '—') {
        conversions = 0;
      } else {
        const n = normalizeNumber(conversionsText, decimalComma);
        conversions =
          n === null || n.startsWith('-') ? 'invalid' : Math.round(Number(n) * 100) / 100;
      }
    }
    if ([cost, impressions, clicks, value, conversions].includes('invalid')) {
      return skip('a figure is not a number');
    }

    const key = `${name}\u0000${date}`;
    const existing = byKey.get(key);
    const add = (a: number | null, b: number | null) => (a === null ? b : a + (b ?? 0));
    if (existing) {
      // Several rows for one campaign and day (ad sets or ads): added together.
      existing.cost_micros += cost as number;
      existing.impressions = add(existing.impressions, impressions as number | null);
      existing.clicks = add(existing.clicks, clicks as number | null);
      existing.conversions =
        existing.conversions === null
          ? null
          : Math.round((existing.conversions + ((conversions as number | null) ?? 0)) * 100) / 100;
      existing.conversion_value_micros = add(
        existing.conversion_value_micros,
        value as number | null,
      );
    } else {
      byKey.set(key, {
        campaign_name: name,
        date,
        cost_micros: cost as number,
        impressions: impressions as number | null,
        clicks: clicks as number | null,
        conversions: conversions as number | null,
        conversion_value_micros: value as number | null,
      });
    }
  });

  const days = [...byKey.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.campaign_name.localeCompare(b.campaign_name),
  );
  if (days.length === 0) {
    return {
      ok: false,
      problem: skipped[0]
        ? `No row could be read; the first was left out because ${skipped[0].reason} (line ${skipped[0].line}).`
        : 'The report has no campaign rows.',
    };
  }
  const dateFrom = days[0]!.date;
  const dateTo = days[days.length - 1]!.date;
  const span = (Date.parse(dateTo) - Date.parse(dateFrom)) / 86_400_000 + 1;
  if (span > MAX_SPAN_DAYS) {
    return {
      ok: false,
      problem: `The report covers ${span} days; upload at most a year at a time.`,
    };
  }

  return {
    ok: true,
    report: {
      currency,
      date_from: dateFrom,
      date_to: dateTo,
      campaigns: new Set(days.map((d) => d.campaign_name)).size,
      days: days.length,
      conversion_column:
        columns.conversions === undefined ? null : headers[columns.conversions]!.raw,
      totals: sumDays(days),
      skipped: skipped.slice(0, MAX_SKIPPED_SHOWN),
      skipped_count: skipped.length,
      rows: days,
    },
  };
}

/**
 * Adds up days. A figure is null (unknown) when any day lacks it: a total over only the known
 * days would understate it.
 */
export function sumDays(
  days: ReadonlyArray<Omit<ReportDay, 'campaign_name' | 'date'>>,
): ReportTotals {
  const sum = (pick: (d: (typeof days)[number]) => number | null) =>
    days.length === 0 || days.some((d) => pick(d) === null)
      ? null
      : days.reduce((total, d) => total + (pick(d) as number), 0);
  const conversions = sum((d) => d.conversions);
  return {
    cost_micros: days.reduce((total, d) => total + d.cost_micros, 0),
    impressions: sum((d) => d.impressions),
    clicks: sum((d) => d.clicks),
    conversions: conversions === null ? null : Math.round(conversions * 100) / 100,
    conversion_value_micros: sum((d) => d.conversion_value_micros),
  };
}
