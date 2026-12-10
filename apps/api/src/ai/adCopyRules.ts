/**
 * The checks every line of AI-written ad text passes before an owner sees it. Pure: no I/O.
 *
 * From Google (Google Ads Help and Advertising Policies, read 2026-11-28): 3–15 headlines
 * of at most 30 characters, 2–4 descriptions of at most 90, display paths of at most 15,
 * double-width characters (Chinese, Japanese, Korean) count as two; no repeated
 * punctuation ("!!"), no gimmicky capitals ("FREE"), no emoji, no extra spaces, no phone
 * numbers, no repeated words within a line.
 *
 * AdNest's own, stricter rules (Google's pages do not settle them, so AdNest errs on the
 * safe side): no "!" in headlines and at most one in the whole ad; no unverifiable claims
 * ("#1", "best", "guaranteed", shipping promises, deals and price judgements…); no duplicate lines; a display path 2 only
 * with a path 1; and no number that is not in AdNest's facts, so the model cannot invent a
 * price, a discount or a count.
 *
 * A bad line is dropped, never rewritten. A draft that falls below Google's minimum
 * number of lines is refused.
 */
import { RSA_LIMITS } from '@adnest/shared';

/** Google's width: double-width scripts count as two characters. */
export function adTextLength(text: string): number {
  let length = 0;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    const wide =
      (code >= 0x1100 && code <= 0x115f) || // Hangul Jamo
      (code >= 0x2e80 && code <= 0xa4cf) || // CJK radicals … Yi
      (code >= 0xac00 && code <= 0xd7a3) || // Hangul syllables
      (code >= 0xf900 && code <= 0xfaff) || // CJK compatibility ideographs
      (code >= 0xfe30 && code <= 0xfe4f) || // CJK compatibility forms
      (code >= 0xff00 && code <= 0xff60) || // full-width forms
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x20000 && code <= 0x3fffd); // CJK extensions
    length += wide ? 2 : 1;
  }
  return length;
}

/**
 * Typographic look-alikes models (and word processors) write, with the plain character Google
 * shows the same way: non-breaking and other special spaces, invisible characters, special
 * hyphens and dashes (a model wrote U+2011 non-breaking hyphens, seen 2026-11-28), curly quotes.
 */
const LOOK_ALIKES: Array<[RegExp, string]> = [
  [/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, ' '],
  [/[\u00ad\u200b-\u200d\u2060\ufeff]/g, ''],
  [/[\u2010-\u2015\u2212]/g, '-'],
  [/[\u2018\u2019\u201a\u2032]/g, "'"],
  [/[\u201c\u201d\u201e\u2033]/g, '"'],
];

/**
 * Ad text with look-alike characters replaced by plain ones and spaces tidied. Applied before
 * a line is checked or stored and again when the copy sent to Google is built, so what Google
 * receives (and what the read-back compares) is plain text. Changes nothing a person would see.
 */
export function cleanAdText(text: string): string {
  let clean = text;
  for (const [pattern, plain] of LOOK_ALIKES) clean = clean.replace(pattern, plain);
  return clean.replace(/ {2,}/g, ' ').trim();
}

/** The same for every line and display path of an ad. */
export function cleanAd<
  T extends {
    headlines: string[];
    descriptions: string[];
    path1: string | null;
    path2: string | null;
  },
>(ad: T): T {
  const path = (value: string | null) => (value === null ? null : cleanAdText(value) || null);
  return {
    ...ad,
    headlines: ad.headlines.map(cleanAdText),
    descriptions: ad.descriptions.map(cleanAdText),
    path1: path(ad.path1),
    path2: path(ad.path2),
  };
}

const EMOJI = /\p{Extended_Pictographic}/u;
const REPEATED_PUNCTUATION = /([!?.,:;@#$%&*+=~^_-])\1/;
/** Seven or more digits, allowing spaces, dots, dashes and brackets between them. */
const PHONE = /(?:\+?\d[\s().-]*){7,}/;
/**
 * Claims AdNest cannot check against its facts: rankings, guarantees, awards, shipping and
 * delivery promises, and offers or price judgements. (Seen 2026-11-28: a model wrote "fast US
 * shipping", "ready to ship" and "great price" for a store that states none of them.)
 */
const CLAIMS = new RegExp(
  [
    String.raw`#\s?1\b`,
    String.raw`\bno\.?\s?1\b`,
    String.raw`\bnumber one\b`,
    String.raw`\bbest\b`,
    String.raw`\bcheapest\b`,
    String.raw`\blowest price`,
    String.raw`\bguarantee`,
    String.raw`\baward`,
    String.raw`\bofficial\b`,
    String.raw`\btop[- ]rated\b`,
    String.raw`\btrusted\b`,
    String.raw`\b(?:top|high)[- ]quality\b`,
    // Shipping and delivery promises.
    String.raw`\b(?:free|fast|quick|express|same[- ]day|next[- ]day|overnight|speedy)\s+(?:\w+\s+)?(?:shipping|delivery)\b`,
    String.raw`\bships?\s+(?:today|fast|free|same[- ]day|next[- ]day|in\b)`,
    String.raw`\bready to ship\b`,
    // Offers and price judgements.
    String.raw`\bdeals?\b`,
    String.raw`\bsale\b`,
    String.raw`\bdiscount`,
    String.raw`\b\d+\s?%\s?off\b`,
    String.raw`\bgreat (?:price|value|deal)`,
    String.raw`\bbargain`,
    String.raw`\bclearance\b`,
  ].join('|'),
  'i',
);

/**
 * Lines that speak as if the advertiser knew something sensitive about the reader: their age,
 * health, money troubles or insurance situation ("Are you over 65?", "Struggling with debt?",
 * "Your diabetes diagnosis", "You're uninsured"). AdNest's own rule, in line with Google's
 * personalized advertising policy against implying knowledge of sensitive information (that
 * page was not re-read for this rule). Refused for the AI and owners alike. Plain offers stay
 * allowed: "Life insurance for retirees", "Need car insurance?".
 */
const PERSONAL_KNOWLEDGE = new RegExp(
  [
    // "Are you over 65", "if you're pregnant", "you are in debt".
    String.raw`\b(?:are you|you're|youre|you are|if you're|if you are)\s+(?:\w+\s+){0,2}?(?:over|under|aged?|turning|pregnant|diabetic|disabled|sick|ill|in debt|broke|bankrupt|unemployed|uninsured|underinsured|low[- ]income|struggling|retired|elderly|a senior)\b`,
    // "your diagnosis", "your bad credit", "your medical history".
    // Not "your income", "your age" or "your condition": "Protect your income", "Whatever your
    // age" and "Keep your car in top condition" claim nothing about the reader.
    String.raw`\byour\s+(?:\w+\s+)?(?:diagnosis|illness|disease|medical history|(?:health|medical|pre-?existing) (?:problems?|issues?|conditions?)|credit score|bad credit|bankruptcy)\b`,
    // "Struggling with debt?", "you're living with diabetes".
    String.raw`\b(?:struggling|suffering|living|dealing|battling|diagnosed)\s+with\s+[^?.!]{1,30}\?`,
    String.raw`\byou(?:'re| are)?\s+(?:\w+\s+)?(?:struggling|suffering|living|dealing|battling|diagnosed)\s+with\b`,
    // "You were denied coverage", "your policy lapsed", "you need insurance".
    String.raw`\byou\s+(?:were|have been|got)\s+(?:denied|refused|rejected|dropped)\b`,
    String.raw`\byour\s+(?:\w+\s+)?(?:policy|coverage|insurance)\s+(?:lapsed|expired|was cancell?ed|ends?)\b`,
    String.raw`\byou\s+need\s+(?:\w+\s+)?(?:insurance|coverage)\b`,
  ].join('|'),
  'i',
);

/** Why a line speaks as if it knew the reader's sensitive circumstances, or null. */
export function personalKnowledgeProblem(text: string): string | null {
  return PERSONAL_KNOWLEDGE.test(text)
    ? "it speaks as if it knew the reader's age, health, money or insurance situation"
    : null;
}

/**
 * The same claims in words, for the prompts: a model that is told exactly what the check
 * refuses writes fewer lines that are dropped. A test checks every one is refused by CLAIMS.
 */
export const CLAIM_EXAMPLES = [
  'best',
  '#1',
  'no. 1',
  'number one',
  'cheapest',
  'lowest price',
  'guarantee',
  'guaranteed',
  'award',
  'official',
  'top-rated',
  'trusted',
  'top quality',
  'high quality',
  'free shipping',
  'fast delivery',
  'ships today',
  'ready to ship',
  'deal',
  'deals',
  'sale',
  'discount',
  '10% off',
  'great price',
  'great value',
  'bargain',
  'clearance',
] as const;

/**
 * Any mention of shipping or delivery. AdNest knows nothing about how a business ships, so
 * these words are refused unless the business's own facts use them (a delivery business may
 * say so).
 */
const SHIPPING = /\b(?:ship(?:s|ped|ping)?|deliver(?:s|ed|y|ies)?)\b/i;

/**
 * Small words a line may use twice. Google's rule is against repetition as a gimmick ("Shoes
 * Shoes Shoes"), not against an ordinary sentence with two "and"s; refusing those cost whole
 * ads their descriptions (seen 2026-12-01: three of four ad groups in a plan lost their ad).
 */
export const SMALL_WORDS: ReadonlySet<string> = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'you',
  'your',
  'our',
  'that',
  'this',
  'are',
  'all',
  'any',
  'can',
  'has',
  'have',
  'not',
  'but',
  'its',
  'out',
  'into',
]);

/**
 * What the facts allow: the numbers in them, words written in capitals there (brands), and
 * whether they speak of shipping or delivery.
 */
export type AllowedText = {
  numbers: ReadonlySet<string>;
  capitalWords: ReadonlySet<string>;
  mentionsShipping?: boolean;
};

/** Why a line may not be used, or null when it may. */
export function lineProblem(
  text: string,
  kind: 'headline' | 'description',
  allowed: AllowedText,
): string | null {
  const limit = kind === 'headline' ? RSA_LIMITS.headlineLength : RSA_LIMITS.descriptionLength;
  return textProblem(text, limit, allowed, { noExclamation: kind === 'headline', noRepeats: true });
}

/**
 * The same checks for any text AdNest shows or publishes on an owner's behalf: length,
 * spacing, emoji, repeated punctuation, capitals, phone numbers, web addresses, lines implying
 * knowledge of the reader's sensitive circumstances (also for owners' own lines), unverifiable
 * claims and numbers not in AdNest's facts. `noRepeats` refuses a word used twice (fine
 * for an ad line, wrong for a paragraph); `noExclamation` refuses "!".
 */
export function textProblem(
  text: string,
  limit: number,
  allowed: AllowedText,
  {
    noExclamation = false,
    noRepeats = false,
    facts = true,
  }: {
    noExclamation?: boolean;
    noRepeats?: boolean;
    /**
     * False leaves out AdNest's own fact rules (capitals, claims, shipping, repeated words,
     * numbers not in its facts) and keeps Google's limits and formatting rules.
     */
    facts?: boolean;
  } = {},
): string | null {
  if (text.trim() === '') return 'it is empty';
  if (text !== text.trim() || /\s{2,}/.test(text)) return 'it has extra spaces';
  if (adTextLength(text) > limit) return `it is longer than ${limit} characters`;
  if (EMOJI.test(text)) return 'it has an emoji';
  if (REPEATED_PUNCTUATION.test(text)) return 'it repeats punctuation or a symbol';
  if (noExclamation && text.includes('!')) {
    return limit === RSA_LIMITS.headlineLength
      ? 'a headline may not have "!"'
      : 'it may not have "!"';
  }
  if (facts) {
    for (const word of text.match(/\b[A-Z]{4,}\b/g) ?? []) {
      if (!allowed.capitalWords.has(word)) return `it has "${word}" in capitals`;
    }
  }
  if (PHONE.test(text)) return 'it looks like it has a phone number';
  if (/https?:\/\/|www\./i.test(text)) return 'it has a web address';
  const personal = personalKnowledgeProblem(text);
  if (personal) return personal;
  if (!facts) return null;
  if (CLAIMS.test(text))
    return 'it makes a claim AdNest cannot check (best, #1, guarantee, shipping promises, deals…)';
  if (!allowed.mentionsShipping && SHIPPING.test(text)) {
    return 'it speaks of shipping or delivery, which AdNest has no facts about';
  }
  const words = (text.toLowerCase().match(/\p{L}{3,}/gu) ?? []).filter(
    (word) => !SMALL_WORDS.has(word),
  );
  if (noRepeats && new Set(words).size < words.length) return 'it repeats a word';
  for (const number of text.match(/\d+(?:[.,]\d+)?/g) ?? []) {
    if (!allowed.numbers.has(number.replace(',', '.'))) {
      return `it has the number ${number}, which is not in AdNest's facts`;
    }
  }
  return null;
}

/**
 * A line an owner typed: `error` breaks Google's limits or formatting rules and blocks saving;
 * `warning` only breaks AdNest's stricter fact rules (the owner knows their own business, so
 * they decide). At most one of the two is set.
 */
export function ownerLineCheck(
  text: string,
  kind: 'headline' | 'description',
  allowed: AllowedText,
): { error: string | null; warning: string | null } {
  const limit = kind === 'headline' ? RSA_LIMITS.headlineLength : RSA_LIMITS.descriptionLength;
  const options = { noExclamation: kind === 'headline', noRepeats: true };
  const error = textProblem(text, limit, allowed, { ...options, facts: false });
  if (error) return { error, warning: null };
  return { error: null, warning: textProblem(text, limit, allowed, options) };
}

/** Why a display path may not be used, or null when it may. */
export function pathProblem(path: string): string | null {
  if (adTextLength(path) > RSA_LIMITS.pathLength) {
    return `it is longer than ${RSA_LIMITS.pathLength} characters`;
  }
  if (!/^[\p{L}\p{N}-]+$/u.test(path)) return 'it may only have letters, numbers and dashes';
  return null;
}

/**
 * What these texts (prices, names, keywords from AdNest's data) allow in ad text: every
 * number in them, and every word they write in capitals.
 */
export function allowedFrom(texts: Array<string | null | undefined>): AllowedText {
  const found = new Set<string>();
  const capitalWords = new Set<string>();
  for (const text of texts) {
    for (const word of text?.match(/\b[A-Z]{4,}\b/g) ?? []) capitalWords.add(word);
  }
  for (const text of texts) {
    for (const number of text?.match(/\d+(?:[.,]\d+)?/g) ?? []) {
      const plain = number.replace(',', '.');
      found.add(plain);
      // "19.99" also allows "19" (as in "From $19"), never the other way round.
      found.add(plain.split('.')[0]!);
    }
  }
  const mentionsShipping = texts.some((text) => (text ? SHIPPING.test(text) : false));
  return { numbers: found, capitalWords, mentionsShipping };
}

export type CheckedAd = {
  headlines: string[];
  descriptions: string[];
  path1: string | null;
  path2: string | null;
  /** Why lines were dropped. */
  dropped: string[];
};

/**
 * Keeps the lines that pass, in order, without duplicates and within Google's maximum
 * counts; returns null with the reason when too few remain.
 */
export function checkAd(
  ad: { headlines: string[]; descriptions: string[]; path1: string | null; path2: string | null },
  allowed: AllowedText,
):
  | CheckedAd
  | {
      refused: string;
      kept: { headlines: string[]; descriptions: string[] };
      /** Why its lines were dropped: what left it short. */
      dropped: string[];
    } {
  ad = cleanAd(ad);
  const dropped: string[] = [];
  const keep = (lines: string[], kind: 'headline' | 'description', max: number) => {
    const kept: string[] = [];
    const seen = new Set<string>();
    for (const line of lines) {
      const problem = lineProblem(line, kind, allowed);
      const key = line.trim().toLowerCase();
      if (problem) dropped.push(`${kind} "${line.slice(0, 60)}": ${problem}`);
      else if (seen.has(key)) dropped.push(`${kind} "${line.slice(0, 60)}": it is a duplicate`);
      else if (kept.length >= max)
        dropped.push(`${kind} "${line.slice(0, 60)}": over Google's ${max}`);
      else {
        kept.push(line);
        seen.add(key);
      }
    }
    return kept;
  };
  const headlines = keep(ad.headlines, 'headline', RSA_LIMITS.maxHeadlines);
  const descriptions = keep(ad.descriptions, 'description', RSA_LIMITS.maxDescriptions);
  const lines = [...headlines, ...descriptions].join(' ');
  // The lines that did pass, so a refused ad can be completed instead of written again.
  const kept = { headlines, descriptions };
  if ((lines.match(/!/g) ?? []).length > 1) {
    return { refused: 'the ad has more than one "!"', kept, dropped };
  }
  if (headlines.length < RSA_LIMITS.minHeadlines) {
    return {
      refused: `fewer than ${RSA_LIMITS.minHeadlines} headlines passed the checks`,
      kept,
      dropped,
    };
  }
  if (descriptions.length < RSA_LIMITS.minDescriptions) {
    return {
      refused: `fewer than ${RSA_LIMITS.minDescriptions} descriptions passed the checks`,
      kept,
      dropped,
    };
  }

  let path1 = ad.path1?.trim() || null;
  let path2 = ad.path2?.trim() || null;
  const p1 = path1 ? pathProblem(path1) : null;
  if (p1) {
    dropped.push(`display path "${path1}": ${p1}`);
    path1 = null;
  }
  const p2 = path2 ? pathProblem(path2) : null;
  if (p2) dropped.push(`display path "${path2}": ${p2}`);
  if (p2 || !path1) path2 = null;
  return { headlines, descriptions, path1, path2, dropped };
}
