import type { PlanFigure, PlanForecast, PlanKeyword } from '@adnest/shared';
import { negativeBlocks, normalizeKeywordText } from '../ai/keywords';
import type { SearchTermDay } from '../repositories/types';
import { DAYS_PER_MONTH } from './searchPlan';

/*
 * A Flight Plan's forecast, from the account's own synced search terms only. Pure. Every figure
 * says whether Google reported it, code derived it, or it is an estimate; unknown is null with
 * the reason, never zero. No model sees or writes these figures.
 */

export const HISTORY_DAYS = 30;
/** Matching clicks before a click is priced from them. */
export const FORECAST_MIN_CLICKS = 20;
export const GOOGLE_FORECAST_WHY =
  'Google’s own forecast (Keyword Planner) needs a higher level of Google Ads API access than AdNest has today, so it is not shown yet.';

const reported = (value: number, note: string): PlanFigure => ({ value, kind: 'reported', note });
const derived = (value: number, note: string): PlanFigure => ({ value, kind: 'derived', note });
const estimated = (value: number, note: string): PlanFigure => ({ value, kind: 'estimated', note });
const unknown = (note: string): PlanFigure => ({ value: null, kind: null, note });

/** A plan keyword shows for a search the way a negative of the same text would block it. */
const matches = (k: PlanKeyword, searchTerm: string) => negativeBlocks(k, searchTerm);

export function forecastPlan(input: {
  keywords: PlanKeyword[];
  dailyBudgetMicros: number | null;
  /** The last HISTORY_DAYS days of synced search terms. */
  terms: SearchTermDay[];
  /** Campaign id → name, for the campaigns the matched searches came through. */
  campaignNames: Map<string, string>;
  trackingRecording: boolean;
}): { forecast: PlanForecast; matchedTerms: string[] } {
  const { keywords, dailyBudgetMicros: budget, trackingRecording } = input;
  const matchedRows = input.terms.filter((row) =>
    keywords.some((k) => matches(k, row.search_term)),
  );
  const matchedTerms = [...new Set(matchedRows.map((r) => normalizeKeywordText(r.search_term)))];
  const clicks = matchedRows.reduce((s, r) => s + r.clicks, 0);
  const cost = matchedRows.reduce((s, r) => s + r.cost_micros, 0);
  const conversions = Math.round(matchedRows.reduce((s, r) => s + r.conversions, 0) * 100) / 100;

  const none = `None of the plan’s keywords matched a search in your account over the last ${HISTORY_DAYS} days.`;
  const noTracking = 'Conversion tracking is not recording, so conversions are not known.';
  const few = `Fewer than ${FORECAST_MIN_CLICKS} matching clicks in ${HISTORY_DAYS} days: too few to price a click.`;
  const fromHistory = `Searches in your account over the last ${HISTORY_DAYS} days that the plan’s keywords match.`;

  const cpc = clicks >= FORECAST_MIN_CLICKS ? cost / clicks : null;
  const rate = trackingRecording && cpc !== null ? conversions / clicks : null;
  const perDay = cpc !== null && cpc > 0 && budget !== null ? budget / cpc : null;
  /** Why a figure is unknown: the first thing it needs that is missing. */
  const why = (needs: { tracking?: boolean; budget?: boolean }) =>
    needs.tracking && !trackingRecording
      ? noTracking
      : matchedRows.length === 0
        ? none
        : cpc === null
          ? few
          : needs.budget && budget === null
            ? 'No daily budget set yet.'
            : `No matching click converted in ${HISTORY_DAYS} days.`;

  const forecast: PlanForecast = {
    history_days: HISTORY_DAYS,
    keywords_with_history: keywords.filter((k) =>
      matchedRows.some((r) => matches(k, r.search_term)),
    ).length,
    keywords_total: keywords.length,
    matched_clicks: matchedRows.length ? reported(clicks, fromHistory) : unknown(none),
    matched_cost_micros: matchedRows.length ? reported(cost, fromHistory) : unknown(none),
    matched_conversions:
      trackingRecording && matchedRows.length
        ? reported(conversions, fromHistory)
        : unknown(why({ tracking: true })),
    cost_per_click_micros:
      cpc !== null
        ? derived(Math.round(cpc), 'Cost ÷ clicks of the matching searches.')
        : unknown(why({})),
    conversion_rate:
      rate !== null
        ? derived(
            Math.round(rate * 10_000) / 10_000,
            'Conversions ÷ clicks of the matching searches.',
          )
        : unknown(why({ tracking: true })),
    clicks_per_day:
      perDay !== null
        ? estimated(
            Math.round(perDay * 10) / 10,
            'If the whole daily budget is spent at your account’s cost per click. Real demand may be lower.',
          )
        : unknown(why({ budget: true })),
    conversions_per_day:
      perDay !== null && rate !== null
        ? estimated(Math.round(perDay * rate * 100) / 100, 'Clicks a day × the conversion rate.')
        : unknown(why({ tracking: true, budget: true })),
    cost_per_conversion_micros:
      cpc !== null && rate !== null && rate > 0
        ? estimated(Math.round(cpc / rate), 'Cost per click ÷ the conversion rate.')
        : unknown(why({ tracking: true })),
    max_month_spend_micros:
      budget !== null
        ? derived(
            Math.round(budget * DAYS_PER_MONTH),
            `Google never charges more than the daily budget × ${DAYS_PER_MONTH} in a month.`,
          )
        : unknown('No daily budget set yet.'),
    overlap_campaigns: [
      ...new Set(
        matchedRows
          .map((r) => input.campaignNames.get(r.campaign_id))
          .filter((n): n is string => !!n),
      ),
    ].sort(),
    google_forecast: { available: false, why: GOOGLE_FORECAST_WHY },
  };
  return { forecast, matchedTerms };
}

/** What the forecast adds to a plan's risk and confidence reasons. */
export function forecastReasons(forecast: PlanForecast): { risk: string[]; confidence: string[] } {
  const { keywords_with_history: n, keywords_total: total, overlap_campaigns: overlap } = forecast;
  return {
    risk: overlap.length
      ? [
          `The searches this plan relies on already reach ${overlap.join(', ')}: the new campaign would compete with ${overlap.length === 1 ? 'it' : 'them'} for the same searches`,
        ]
      : [],
    confidence: [
      n > 0
        ? `${n} of ${total} keywords match searches in your account; the forecast is based on those`
        : 'No keyword matches a search in your account yet, so there is no forecast from your own figures',
    ],
  };
}
