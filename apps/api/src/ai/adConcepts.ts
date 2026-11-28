/**
 * AdNest's library of ad concepts: the angles an ad can take, curated by people, not
 * invented by the model. For each request code picks the concepts that fit what is known
 * (retrieval) and the model writes one ad per concept, so the drafts differ in idea, not
 * only in wording. Pure: no I/O.
 *
 * A concept that rests on a fact (a price, a best seller) is only offered when AdNest has
 * that fact; the model is then given the fact and may not go beyond it. There is no
 * urgency or scarcity concept on purpose: AdNest's rules cut spending on products running
 * out, and invented urgency is misleading.
 */

export type AdFacts = {
  hasProduct: boolean;
  /** The product's price is known. */
  hasPrice: boolean;
  /** The product is among the store's best sellers over the last 30 days. */
  isBestSeller: boolean;
  /** There are keywords to take the searcher's words from. */
  hasKeywords: boolean;
};

export type AdConcept = {
  key: string;
  name: string;
  /** What the model is asked to write, in one or two sentences. */
  brief: string;
  /** Whether AdNest knows what this concept needs. */
  fits: (facts: AdFacts) => boolean;
  /** Higher first: concepts backed by facts beat generic ones. */
  weight: (facts: AdFacts) => number;
};

export const AD_CONCEPTS: readonly AdConcept[] = [
  {
    key: 'product_spotlight',
    name: 'Product spotlight',
    brief:
      'Put the product itself first: what it is and what it is for, in the product’s own terms. Name the product.',
    fits: (f) => f.hasProduct,
    weight: () => 5,
  },
  {
    key: 'best_seller',
    name: 'Customer favourite',
    brief:
      'Say that this product is one of the store’s best sellers right now. Do not add numbers of customers, reviews or ratings: only that it sells well.',
    fits: (f) => f.hasProduct && f.isBestSeller,
    weight: () => 6,
  },
  {
    key: 'clear_price',
    name: 'Clear price',
    brief:
      'Be upfront about the price, exactly as given, so people who click already know it. No discounts or offers unless given.',
    fits: (f) => f.hasProduct && f.hasPrice,
    weight: () => 4,
  },
  {
    key: 'searcher_words',
    name: 'Their words',
    brief:
      'Mirror what people search for: use the themes of the keywords in the headlines, so the ad reads as the answer to the search.',
    fits: (f) => f.hasKeywords,
    weight: () => 4,
  },
  {
    key: 'benefit_first',
    name: 'Benefit first',
    brief:
      'Lead with what the buyer gets or how their day is better, not with features. Concrete, plain benefits only.',
    fits: () => true,
    weight: () => 3,
  },
  {
    key: 'problem_solution',
    name: 'Problem, then solution',
    brief:
      'Name a common problem the buyer has in one line, then show the product or store as the way out.',
    fits: () => true,
    weight: () => 3,
  },
  {
    key: 'question_hook',
    name: 'Question',
    brief:
      'Open with a short question the searcher is already asking themselves, then answer it in the other lines.',
    fits: () => true,
    weight: () => 2,
  },
  {
    key: 'why_us',
    name: 'Why us',
    brief:
      'Say why to choose this store, using only what the data says (what it sells, the product). Never invent shipping, returns, guarantees, awards or reviews.',
    fits: () => true,
    weight: () => 2,
  },
];

const byKey = new Map(AD_CONCEPTS.map((concept) => [concept.key, concept]));

export const conceptName = (key: string): string => byKey.get(key)?.name ?? key;

/**
 * The concepts for one request: those that fit the facts, strongest first, leaving out the
 * ones used most recently for this campaign while enough others remain, so each request
 * brings new ideas. Deterministic.
 */
export function pickConcepts(
  facts: AdFacts,
  { recentlyUsed = [], count = 3 }: { recentlyUsed?: string[]; count?: number } = {},
): AdConcept[] {
  const fitting = AD_CONCEPTS.filter((concept) => concept.fits(facts)).sort(
    (a, b) => b.weight(facts) - a.weight(facts) || a.key.localeCompare(b.key),
  );
  const recent = new Set(recentlyUsed);
  const fresh = fitting.filter((concept) => !recent.has(concept.key));
  const chosen =
    fresh.length >= count ? fresh : [...fresh, ...fitting.filter((c) => recent.has(c.key))];
  return chosen.slice(0, count);
}
