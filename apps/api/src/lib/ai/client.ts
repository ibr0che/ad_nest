import type { z } from 'zod';
import { selectModel, type AiModels, type AiTaskType } from './models';

/**
 * The contract every model provider implements. The rest of the app knows only this file:
 * it never imports a provider, and nothing here names one.
 *
 * A client is given no tools. It sends one prompt and returns JSON in a fixed shape, so
 * everything the model "does" is whatever the caller chooses to do with its answer.
 */

export type AiFailure =
  | 'not_authorized'
  | 'rate_limited'
  | 'refused'
  | 'cut_off'
  | 'invalid_output'
  | 'unavailable'
  /** The account has no credit left (OpenRouter: 402). */
  | 'out_of_credit'
  /** No provider meets the routing and privacy requirements (OpenRouter: 503). */
  | 'no_eligible_provider';

/** Why a call produced nothing usable. `message` is safe to log; it never holds a key. */
export class AiError extends Error {
  constructor(
    public readonly failure: AiFailure,
    message: string,
  ) {
    super(message);
    this.name = 'AiError';
  }
}

export type AiUsage = {
  input_tokens: number;
  output_tokens: number;
  /**
   * What the provider says the call cost, in US dollar micros, when it says (OpenRouter
   * reports every call's cost in credits, bought at one US dollar each). Named after the
   * `ai_runs` column it fills.
   */
  estimated_cost_micros?: number;
};

export type AiResult<T> = {
  output: T;
  /** The model that actually answered, as the provider reports it. */
  model: string;
  usage: AiUsage;
};

/** Turns texts into vectors whose distance says how close they are in meaning. */
export type AiEmbeddings = {
  /** Vectors of different models cannot be compared, so this is stored with each one. */
  model: string;
  /** One vector per text, in the same order. Throws AiError. */
  embed(texts: string[]): Promise<number[][]>;
};

/** What Google Ads Help says about a question, and the help pages it came from. */
export type HelpAnswer = { text: string; sources: Array<{ url: string; title: string }> };

/** Looks an owner's question up in Google Ads Help. Throws AiError; null when it has no answer. */
export type AiHelpSearch = { search(question: string): Promise<HelpAnswer | null> };

/**
 * Public web research: the model searches and reads pages, then answers in `schema`.
 * `seenUrls` are the pages the provider reports the search returned or the model fetched or
 * cited, so code can drop any source the model named without reading it. Throws AiError.
 */
export type AiWebResearch = {
  research<T>(input: {
    instructions: string;
    input: string;
    schema: z.ZodType<T>;
  }): Promise<AiResult<T> & { seenUrls: string[] }>;
};

export type AiClient = {
  /** The provider's id from the list in `lib/ai/index.ts`, e.g. `ollama`. For display and logs. */
  provider: string;
  /** True when the model runs on the server's own machine: slower, and nothing leaves it. */
  local: boolean;
  /** The configured model, for records of calls that failed before any answer. */
  model: string;
  /** Other settings in words, for the start-up log (e.g. provider routing). Never a secret. */
  settings?: string;
  /**
   * The model for each task role, for a provider that routes by task (OpenRouter). Absent:
   * every task runs on `model`.
   */
  models?: AiModels;
  /** Present when AI_EMBEDDING_MODEL is set. */
  embeddings?: AiEmbeddings;
  /** Present for OpenRouter, whose web search can read Google Ads Help. */
  helpSearch?: AiHelpSearch;
  /** Present for OpenRouter, whose web search and fetch tools can read public pages. */
  webResearch?: AiWebResearch;
  /**
   * One request, one answer shaped like `schema`. Throws AiError otherwise. `task` picks the
   * model role (default ROUTINE_ANALYSIS); a provider without roles ignores it.
   */
  generate<T>(input: {
    system: string;
    user: string;
    schema: z.ZodType<T>;
    task?: AiTaskType;
  }): Promise<AiResult<T>>;
};

/** The model a client will use for a task, for records of calls that failed. */
export function modelFor(client: AiClient, task: AiTaskType = 'ROUTINE_ANALYSIS'): string {
  return client.models ? selectModel(client.models, task) : client.model;
}

/** An address in one form for comparing: http(s) only, no fragment, no trailing slash. */
export function normalizeUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    url.hash = '';
    return url.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

/** Whether a server address points at this machine. */
export function isLocalUrl(url: string): boolean {
  const { hostname } = new URL(url);
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostname) || hostname.endsWith('.localhost');
}

/**
 * Reads a model's text answer as JSON in the requested shape. For providers that return
 * text: tolerates a Markdown code fence around the JSON, which small models often add.
 */
export function parseJsonAnswer<T>(text: string, schema: z.ZodType<T>): T {
  const unfenced = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  let json: unknown;
  try {
    json = JSON.parse(unfenced);
  } catch {
    throw new AiError('invalid_output', 'The answer was not valid JSON');
  }
  const output = schema.safeParse(json);
  if (!output.success) {
    throw new AiError('invalid_output', 'The answer was not in the requested shape');
  }
  return output.data;
}
