import type {
  AutopilotRecord,
  AutopilotSettings,
  LimitKey,
  PlanId,
  UsageFeature,
  AdDraft,
  AiChat,
  AiChatFolder,
  AiExchange,
  AiSkippedSuggestion,
  ApprovalListQuery,
  AutopilotRemoval,
  AutopilotWriting,
  ApprovalRequest,
  AuditLogEntry,
  BudgetSettings,
  BusinessProfile,
  Campaign,
  CampaignPlan,
  PlanChecks,
  SearchCampaignPlan,
  KeywordMatchType,
  ChangeAttempt,
  CampaignStatus,
  Connection,
  OrgRole,
  NewAuditLogEntry,
  Organization,
  PaginationQuery,
  ExternalEvent,
  Profile,
  Role,
  Product,
  SyncRun,
  UpdateBudgetSettingsInput,
  UpdateBusinessProfileInput,
  EntitlementOverride,
  Subscription,
  TikTokAdAccount,
  TikTokGrant,
} from '@adnest/shared';
import type { OrderFacts, VariantFacts } from '../metrics/business';
import type { CatalogProduct, ProductDay, ProductLink } from '../metrics/productMapping';
import type { AiRunFacts, MachineProposalFacts } from '../metrics/aiUsage';
import type { AiTaskType } from '../lib/ai';
import type { PageContent } from '../landing/landingPage';

export type Page<T> = { data: T[]; total: number };

export type ProfilePatch = {
  role?: Role;
  disabled_at?: string | null;
  organization_id?: string | null;
  org_role?: OrgRole;
  full_name?: string;
  avatar_path?: string | null;
};

/** Thrown by AuthAdmin.inviteUser when the email already belongs to an account. */
export class EmailAlreadyRegisteredError extends Error {
  constructor() {
    super('Email already registered');
    this.name = 'EmailAlreadyRegisteredError';
  }
}

/** Thrown by AuthAdmin.inviteUser when the email provider's send limit is reached. */
export class InviteEmailRateLimitedError extends Error {
  constructor() {
    super('Invitation email rate limit reached');
    this.name = 'InviteEmailRateLimitedError';
  }
}

/**
 * Thrown by AuthAdmin.inviteUser when the auth provider refuses to email the address:
 * - `invalid`: the address or its domain cannot receive mail.
 * - `not_authorized`: the project's built-in email service only delivers to the
 *   project's own team until a custom SMTP provider is configured.
 */
export class InviteEmailRejectedError extends Error {
  constructor(public readonly reason: 'invalid' | 'not_authorized') {
    super(`Invitation email rejected: ${reason}`);
    this.name = 'InviteEmailRejectedError';
  }
}

export interface ProfileRepository {
  findById(id: string): Promise<Profile | null>;
  /** Emails are stored lower-case; pass a lower-cased address. */
  findByEmail(email: string): Promise<Profile | null>;
  list(page: PaginationQuery): Promise<Page<Profile>>;
  /** Members of one organization. The filter is part of the query, never applied afterwards. */
  listByOrganization(organizationId: string, page: PaginationQuery): Promise<Page<Profile>>;
  countByOrganization(organizationId: string): Promise<number>;
  /** Owners of an organization who are not disabled. */
  countOwners(organizationId: string): Promise<number>;
  /** The owners themselves (not disabled), for emails AdNest sends them. */
  listOwners(organizationId: string): Promise<Profile[]>;
  update(id: string, patch: ProfilePatch): Promise<Profile>;
}

export interface OrganizationRepository {
  findById(id: string): Promise<Organization | null>;
  list(page: PaginationQuery): Promise<Page<Organization>>;
  create(name: string): Promise<Organization>;
  rename(id: string, name: string): Promise<Organization>;
  delete(id: string): Promise<void>;
}

export interface AuditLogRepository {
  insert(entry: NewAuditLogEntry): Promise<void>;
  list(page: PaginationQuery): Promise<Page<AuditLogEntry>>;
  listByOrganization(organizationId: string, page: PaginationQuery): Promise<Page<AuditLogEntry>>;
}

/** A campaign as it arrives from its source; ids and timestamps are set by the database. */
export type NewCampaign = Pick<
  Campaign,
  | 'source'
  | 'external_id'
  | 'name'
  | 'status'
  | 'currency'
  | 'daily_budget_micros'
  | 'spend_month_micros'
  | 'clicks_month'
  | 'conversions_month'
>;

export type CampaignPatch = { status?: CampaignStatus; daily_budget_micros?: number };

export interface CampaignRepository {
  listByOrganization(organizationId: string, page: PaginationQuery): Promise<Page<Campaign>>;
  findById(id: string): Promise<Campaign | null>;
  /** Inserts the campaigns, or updates the ones the organization already has. Returns how many. */
  upsertMany(organizationId: string, campaigns: NewCampaign[], syncedAt?: string): Promise<number>;
  /** Removes every campaign the organization has from one source. */
  deleteBySource(organizationId: string, source: string): Promise<void>;
  /** Removes the source's campaigns that were last synced before `syncedBefore`. */
  deleteStale(organizationId: string, source: string, syncedBefore: string): Promise<void>;
  update(id: string, patch: CampaignPatch): Promise<Campaign>;
  /** AdNest's id for each of the source's campaigns, with the source's own id. */
  listExternalIds(
    organizationId: string,
    source: string,
  ): Promise<Array<{ id: string; external_id: string }>>;
}

export type NewApprovalRequest = Pick<
  ApprovalRequest,
  | 'organization_id'
  | 'campaign_id'
  | 'campaign_name'
  | 'kind'
  | 'proposed'
  | 'previous'
  | 'note'
  | 'source'
  | 'reason'
  | 'evidence'
  | 'ai_review'
  | 'requested_by'
> & {
  /** The AI run that proposed it (ai source only). Not returned to the web. */
  ai_run_id?: string;
};

export type ApprovalDecision = {
  status: 'approved' | 'rejected';
  /** Null when Autopilot applied it. */
  decided_by: string | null;
  decision_note: string | null;
  decided_mode?: 'person' | 'autopilot';
  autopilot?: AutopilotRecord | null;
};

export interface ApprovalRepository {
  listByOrganization(
    organizationId: string,
    query: ApprovalListQuery,
  ): Promise<Page<ApprovalRequest>>;
  findById(id: string): Promise<ApprovalRequest | null>;
  create(request: NewApprovalRequest): Promise<ApprovalRequest>;
  /** Records the decision only if the request is still pending; null if it no longer is. */
  decide(id: string, decision: ApprovalDecision): Promise<ApprovalRequest | null>;
  /**
   * Removes every request (waiting or decided) about these campaigns of the organization.
   * Returns how many. Only for sample campaigns, which never reach an ad platform.
   */
  deleteByCampaigns(organizationId: string, campaignIds: string[]): Promise<number>;
  /**
   * Every organization's requests proposed by the AI or AdNest's rules since `from`, with
   * their outcome. For the admin's usage page only.
   */
  listMachineProposalsSince(from: string): Promise<MachineProposalFacts[]>;
  /**
   * Every organization with requests waiting for a decision: how many, and when the newest
   * was made. For the worker's approval emails only.
   */
  pendingByOrganization(): Promise<
    Array<{ organization_id: string; count: number; newest_created_at: string }>
  >;
}

export type NewConnection = Pick<
  Connection,
  | 'provider'
  | 'status'
  | 'external_account_id'
  | 'account_name'
  | 'pending_account_ids'
  | 'account_options'
  | 'login_account_id'
  | 'connected_by'
> & { credentials_encrypted: string };

/** Only getCredentials ever returns the stored (encrypted) credentials. */
export interface ConnectionRepository {
  listByOrganization(organizationId: string): Promise<Connection[]>;
  /** Every organization's connection to one provider. For background jobs only. */
  listByProvider(provider: Connection['provider']): Promise<Connection[]>;
  /** Every organization's connection to this one external account. Never for a request's caller. */
  listByExternalAccount(
    provider: Connection['provider'],
    externalAccountId: string,
  ): Promise<Connection[]>;
  findByProvider(
    organizationId: string,
    provider: Connection['provider'],
  ): Promise<Connection | null>;
  /** Creates the organization's connection for this provider, or replaces it. */
  upsert(organizationId: string, connection: NewConnection): Promise<Connection>;
  setAccount(
    id: string,
    account: Pick<Connection, 'external_account_id' | 'account_name' | 'login_account_id'>,
  ): Promise<Connection>;
  getCredentials(id: string): Promise<string | null>;
  /** Replaces the stored (encrypted) credentials, e.g. after a token refresh. */
  setCredentials(id: string, credentialsEncrypted: string): Promise<void>;
  setStatus(id: string, status: Connection['status']): Promise<void>;
  markSynced(id: string, syncedAt: string): Promise<void>;
  delete(id: string): Promise<void>;
}

/** A product as it arrives from a store; ids and timestamps are set by the database. */
export type NewProduct = Pick<
  Product,
  | 'source'
  | 'external_id'
  | 'title'
  | 'status'
  | 'currency'
  | 'price_micros'
  | 'total_inventory'
  | 'source_updated_at'
> & {
  /** The product's address in the store (/products/<handle>); null when unknown. */
  handle?: string | null;
  /** Plain-text description from the store. */
  description?: string | null;
  /** Its page on the online store; null when not published there. */
  online_store_url?: string | null;
};

/** What a landing page is written from. */
export type ProductDetails = {
  id: string;
  title: string;
  handle: string | null;
  description: string | null;
  online_store_url: string | null;
};

/** A product with its store address, for choosing which products the AI is shown. */
export type ProductWithHandle = Product & { handle: string | null };

export interface ProductRepository {
  listByOrganization(organizationId: string, page: PaginationQuery): Promise<Page<Product>>;
  /** Every product of the organization, by title, read in pages so none is left out. */
  listAll(organizationId: string): Promise<ProductWithHandle[]>;
  /** Inserts the products, or updates the ones already stored, stamping them with `syncedAt`. */
  upsertMany(organizationId: string, products: NewProduct[], syncedAt: string): Promise<void>;
  /** Removes the source's products that were last synced before `syncedBefore`. */
  deleteStale(organizationId: string, source: string, syncedBefore: string): Promise<void>;
  deleteBySource(organizationId: string, source: string): Promise<void>;
  /** AdNest's id for each of the source's products, with the source's own id. */
  listExternalIds(
    organizationId: string,
    source: string,
  ): Promise<Array<{ id: string; external_id: string }>>;
  /** Every one of the source's products, with what product mapping matches on. */
  listCatalog(organizationId: string, source: string): Promise<CatalogProduct[]>;
  /** One product of the organization, with its description and store address; null if none. */
  findDetails(organizationId: string, id: string): Promise<ProductDetails | null>;
}

/** A product variant as it arrives from a store. Money in micros. */
export type NewProductVariant = {
  product_id: string;
  external_id: string;
  title: string;
  sku: string | null;
  currency: string | null;
  price_micros: number | null;
  /** The store's own cost per item; null when not entered (never guessed). */
  unit_cost_micros: number | null;
  inventory_tracked: boolean | null;
  inventory_quantity: number | null;
  source_updated_at: string | null;
};

export interface ProductVariantRepository {
  /** Adds the variants, or updates the ones already stored, stamping them with `syncedAt`. */
  upsertMany(
    organizationId: string,
    variants: NewProductVariant[],
    syncedAt: string,
  ): Promise<void>;
  /** Removes the organization's variants last synced before `syncedBefore`. */
  deleteStale(organizationId: string, syncedBefore: string): Promise<void>;
  /** Every variant of the organization, with its product's title. */
  listWithProducts(organizationId: string): Promise<VariantFacts[]>;
  /** The variants of these products (AdNest ids), only within the organization. */
  listByProducts(
    organizationId: string,
    productIds: string[],
  ): Promise<Array<NewProductVariant & { product_id: string }>>;
}

/** One line of an order. No customer data. */
export type NewOrderLine = {
  external_id: string;
  variant_external_id: string | null;
  sku: string | null;
  quantity: number;
  current_quantity: number;
  unit_price_micros: number | null;
  discounted_total_micros: number | null;
};

/** An order as it arrives from a store, with its lines. No customer data. */
export type NewOrder = {
  source: string;
  external_id: string;
  name: string;
  placed_at: string;
  source_updated_at: string;
  cancelled_at: string | null;
  test: boolean;
  currency: string;
  financial_status: string | null;
  subtotal_micros: number | null;
  total_micros: number;
  refunded_micros: number;
  lines_complete: boolean;
  lines: NewOrderLine[];
};

export interface OrderRepository {
  /** When the most recently changed stored order last changed in the store; null if none. */
  latestSourceUpdate(organizationId: string, source: string): Promise<string | null>;
  /**
   * When the least recently re-read stored order placed on or after `placedFrom` was last
   * synced; null when there is none.
   */
  oldestSyncedSince(
    organizationId: string,
    source: string,
    placedFrom: string,
  ): Promise<string | null>;
  /** Adds or updates the orders; each order's lines are replaced by the ones given. */
  upsertMany(organizationId: string, orders: NewOrder[], syncedAt: string): Promise<void>;
  deleteBySource(organizationId: string, source: string): Promise<void>;
  /** Removes one order (and its lines), e.g. after the store deleted it. */
  deleteOne(organizationId: string, source: string, externalId: string): Promise<void>;
  /** The source's orders placed on or after `placedFrom`, with their lines. */
  listPlacedSince(
    organizationId: string,
    source: string,
    placedFrom: string,
  ): Promise<OrderFacts[]>;
}

export interface BusinessProfileRepository {
  /** Null until an owner saves the profile for the first time. */
  findByOrganization(organizationId: string): Promise<BusinessProfile | null>;
  /** Creates or replaces the organization's profile. */
  upsert(
    organizationId: string,
    profile: UpdateBusinessProfileInput &
      Partial<Pick<BusinessProfile, 'website_text' | 'website_read_at'>>,
    updatedBy: string,
  ): Promise<BusinessProfile>;
  /** Saves the website's text on the existing profile. Leaves `updated_at` alone. */
  saveWebsiteText(organizationId: string, text: string, readAt: string): Promise<BusinessProfile>;
}

export interface BudgetRepository {
  /** Null until the organization saves budget settings for the first time. */
  findByOrganization(organizationId: string): Promise<BudgetSettings | null>;
  /** Creates or replaces the organization's settings. */
  upsert(
    organizationId: string,
    settings: UpdateBudgetSettingsInput,
    updatedBy: string,
  ): Promise<BudgetSettings>;
}

/**
 * One call to the AI model: counts, token usage, and what the page shows again later (the
 * owner's typed request and the AI's summary or answer). Never the account data sent.
 */
export type NewAiRun = {
  organization_id: string;
  requested_by: string | null;
  purpose: string;
  /** What the owner typed, for a typed request. Left out for a review. */
  request?: string;
  /** The AI chat it was asked in; left out when in none. */
  chat_id?: string;
  model: string;
  status: 'succeeded' | 'failed';
  input_tokens: number;
  output_tokens: number;
  proposals_created: number;
  proposals_skipped: number;
  /** What a successful review said; null for a failed run. */
  summary: string | null;
  skipped: AiSkippedSuggestion[];
  error: string | null;
  /** How long the call to the model took, in milliseconds. */
  duration_ms?: number;
  /** Filled in centrally (lib/ai/metering.ts), not by the services. */
  provider?: string | null;
  feature?: UsageFeature | null;
  /** The kind of failure (AiError's failure, or why AdNest dropped the answer). */
  failure?: string | null;
  /**
   * US dollars in micros: the provider's own charge when it reports one (OpenRouter's
   * `usage.cost`), otherwise from AI_PRICES; null when neither is known. Internal.
   */
  estimated_cost_micros?: number | null;
  /** The model role the call ran on (lib/ai/models.ts). Internal. */
  task_type?: AiTaskType | null;
  /** Set by a service that links proposals to this run before it is recorded. */
  id?: string;
  /**
   * What the model was given and answered. Never stored in `ai_runs`: the recording wrapper
   * (billing/aiContextRecording.ts) saves it to `ai_contexts` when recording is on.
   */
  context?: AiCallContext;
};

/** One AI call's prompt and raw answer, as a service hands it over. */
export type AiCallContext = {
  system: string;
  user: string;
  /** The model's raw answer; null when the provider gave none. */
  output: unknown;
};

/** A row of `ai_contexts`. Admin-only. */
export type NewAiContext = {
  ai_run_id: string;
  organization_id: string;
  purpose: string;
  prompt_version: number;
  system_prompt: string;
  user_message: string;
  output: unknown;
};

export interface AiContextRepository {
  insert(context: NewAiContext): Promise<void>;
  /** Whether an admin switched recording off for this organization. */
  isOptedOut(organizationId: string): Promise<boolean>;
  setOptedOut(organizationId: string, optedOut: boolean, actorId: string | null): Promise<void>;
  /** Removes rows created before `before`; returns how many. */
  deleteOld(before: string): Promise<number>;
}

/** One run's cost facts, for the admin's billing view. */
export type AiCostFacts = {
  organization_id: string;
  provider: string | null;
  model: string;
  feature: string | null;
  status: 'succeeded' | 'failed';
  failure: string | null;
  input_tokens: number;
  output_tokens: number;
  estimated_cost_micros: number | null;
  duration_ms: number | null;
};

/** One request and answer as a saved chat keeps it. */
export type AiSavedExchange = {
  created_at: string;
  /** What the owner typed; null for a review of every campaign. */
  request: string | null;
  answer: string | null;
};

/** A conversation kept when the page had one chat that could be cleared (`ai_saved_chats`). */
export type AiSavedChat = {
  id: string;
  organization_id: string;
  saved_by: string | null;
  /** Oldest first. */
  exchanges: AiSavedExchange[];
  created_at: string;
};

export type NewAiChat = Pick<AiChat, 'folder_id' | 'title'> & {
  organization_id: string;
  created_by: string;
};
export type AiChatChange = Partial<Pick<AiChat, 'folder_id' | 'archived_at' | 'last_message_at'>>;

/** The AI page's chats and folders, and what the AI remembers. */
export interface AiChatRepository {
  /** By name. */
  listFolders(organizationId: string): Promise<AiChatFolder[]>;
  findFolder(organizationId: string, id: string): Promise<AiChatFolder | null>;
  createFolder(folder: {
    organization_id: string;
    name: string;
    created_by: string;
  }): Promise<AiChatFolder>;
  /** Null when the organization has no such folder. */
  renameFolder(organizationId: string, id: string, name: string): Promise<AiChatFolder | null>;
  /** Its chats are kept, in no folder. */
  deleteFolder(organizationId: string, id: string): Promise<void>;
  /**
   * Most recently used first, archived ones included. Only one folder's when `folderId` is
   * given; null: only those in no folder.
   */
  listChats(organizationId: string, limit: number, folderId?: string | null): Promise<AiChat[]>;
  findChat(organizationId: string, id: string): Promise<AiChat | null>;
  createChat(chat: NewAiChat): Promise<AiChat>;
  /** Null when the organization has no such chat. */
  updateChat(organizationId: string, id: string, change: AiChatChange): Promise<AiChat | null>;
  /** The AI remembers only what was said after this; null when never told to forget. */
  clearedAt(organizationId: string): Promise<string | null>;
  setClearedAt(organizationId: string, clearedAt: string, actorId: string): Promise<void>;
  /** Whether the AI keeps what it remembers of each folder apart (off by default). */
  separateFolders(organizationId: string): Promise<boolean>;
  setSeparateFolders(organizationId: string, on: boolean): Promise<void>;
  /** The newest saved chats first. */
  listSaved(organizationId: string, limit: number): Promise<AiSavedChat[]>;
  /** Deletes every saved chat of the organization; returns how many. */
  deleteSaved(organizationId: string): Promise<number>;
}

/** One knowledge entry's embedding (`knowledge_embeddings`). Holds no customer data. */
export type KnowledgeEmbedding = {
  entry_id: string;
  model: string;
  content_hash: string;
  embedding: number[];
};

export interface KnowledgeEmbeddingRepository {
  /** The hash of the text each entry was embedded from, by entry id. */
  hashes(model: string): Promise<Map<string, string>>;
  upsert(rows: KnowledgeEmbedding[]): Promise<void>;
  /** The entries closest to the vector, nearest first (cosine similarity). */
  match(query: {
    model: string;
    embedding: number[];
    entryIds: string[];
    limit: number;
  }): Promise<Array<{ entry_id: string; similarity: number }>>;
}

export interface AiRunRepository {
  insert(run: NewAiRun): Promise<void>;
  /** One chat's successful runs for these purposes, newest first, as the page shows them. */
  listExchanges(
    organizationId: string,
    chatId: string,
    purposes: readonly string[],
    limit: number,
  ): Promise<AiExchange[]>;
  /**
   * The organization's successful runs for these purposes created after `since` (all when
   * null), newest first, as the AI remembers them. Only these chats' when `chatIds` is given;
   * a null in it stands for what was said outside any chat.
   */
  listChat(
    organizationId: string,
    purposes: readonly string[],
    since: string | null,
    limit: number,
    chatIds?: ReadonlyArray<string | null>,
  ): Promise<Array<AiSavedExchange & { chat_id: string | null }>>;
  /** Every organization's runs since `from`. For the admin's usage page only. */
  listSince(from: string): Promise<AiRunFacts[]>;
  /**
   * How many successful runs the organization made since `from` (inclusive), for these
   * purposes only, or for every purpose when `purposes` is null. Plan usage limits use it.
   */
  countSucceededSince(
    organizationId: string,
    from: string,
    purposes: readonly string[] | null,
  ): Promise<number>;
  /** Every organization's runs since `from`, with cost facts. Admin only. */
  costSince(from: string): Promise<AiCostFacts[]>;
}

export const JOB_KINDS = ['google_ads.sync', 'shopify.sync', 'stripe.sync'] as const;
export type JobKind = (typeof JOB_KINDS)[number];

/** A row of the worker's queue. The organization comes from here, never from outside. */
export type Job = {
  id: string;
  kind: JobKind;
  organization_id: string;
  run_at: string;
  /** Attempts in a row, including the one that claimed it. */
  attempts: number;
  locked_by: string | null;
  last_error: string | null;
};

/** The worker's queue. For the worker only; never reachable from a request. */
export interface JobRepository {
  /**
   * Adds the job unless the organization already has one of this kind. With `pullIfAfter`, an
   * existing job that is not retrying (no failed attempts) and is due after that time is moved
   * to `runAt`: a job timed under a longer interval than today's. Never moves a job later.
   */
  ensure(kind: JobKind, organizationId: string, runAt: string, pullIfAfter?: string): Promise<void>;
  /**
   * Brings the organization's job of this kind forward to `runAt` (adding it if missing),
   * unless it is already due by then. A burst of calls gives one run.
   */
  runBy(kind: JobKind, organizationId: string, runAt: string): Promise<void>;
  /** Locks up to `limit` due jobs for this worker for `lockSeconds`. Never the same job twice. */
  claim(workerId: string, limit: number, lockSeconds: number): Promise<Job[]>;
  /**
   * Unlocks a claimed job and sets its next run. Only while `workerId` still holds it:
   * returns false when the lock had expired and another worker took the job.
   */
  release(
    id: string,
    workerId: string,
    outcome: { runAt: string; error: string | null; resetAttempts: boolean },
  ): Promise<boolean>;
  delete(id: string): Promise<void>;
}

export type NewSyncRun = Pick<
  SyncRun,
  'connection_id' | 'provider' | 'automatic' | 'started_at'
> & { organization_id: string };

export interface SyncRunRepository {
  /** Records that a sync started. Returns its id. */
  start(run: NewSyncRun): Promise<string>;
  /**
   * Removes every connection's finished runs that started before `before`, except each
   * connection's most recent run. Returns how many were removed.
   */
  deleteOld(before: string): Promise<number>;
  finish(
    id: string,
    result: Pick<SyncRun, 'records' | 'error' | 'finished_at'> & {
      status: 'succeeded' | 'failed';
    },
  ): Promise<void>;
  /** The most recent run of each of these connections (none for a connection never synced). */
  latestByConnections(connectionIds: string[]): Promise<SyncRun[]>;
}

/** One campaign's figures for one day. Money in micros; `date` is yyyy-mm-dd. */
export type DailyMetrics = {
  campaign_id: string;
  date: string;
  impressions: number;
  clicks: number;
  cost_micros: number;
  conversions: number;
  conversion_value_micros: number;
};

export interface MetricsDailyRepository {
  /** Whether the organization has any daily figures yet. */
  hasAny(organizationId: string): Promise<boolean>;
  /**
   * Makes the stored days from `from` to `to` (inclusive) exactly `rows`: rows are added or
   * replaced, and any other stored day in the range (Google no longer reports it) is
   * removed. Safe to repeat.
   */
  replaceRange(
    organizationId: string,
    from: string,
    to: string,
    rows: DailyMetrics[],
    syncedAt: string,
  ): Promise<void>;
  /** Every day from `from` (inclusive) on, for all the organization's campaigns. */
  listSince(organizationId: string, from: string): Promise<DailyMetrics[]>;
}

export interface ProductMetricsDailyRepository {
  /** Whether the organization has any product figures yet. */
  hasAny(organizationId: string): Promise<boolean>;
  /**
   * Makes the stored days from `from` to `to` (inclusive) exactly `rows`, as
   * MetricsDailyRepository.replaceRange does. Safe to repeat.
   */
  replaceRange(
    organizationId: string,
    from: string,
    to: string,
    rows: ProductDay[],
    syncedAt: string,
  ): Promise<void>;
  /** Every day from `from` (inclusive) on. */
  listSince(organizationId: string, from: string): Promise<ProductDay[]>;
}

/** An ad group as copied from Google Ads. */
export type StoredAdGroup = { campaign_id: string; external_id: string; name: string };

/**
 * A keyword in an ad group, or a negative keyword on an ad group or a campaign (then
 * `ad_group_external_id` is ''). Copied from Google Ads by the sync.
 */
export type StoredKeyword = {
  campaign_id: string;
  ad_group_external_id: string;
  criterion_id: string;
  text: string;
  match_type: KeywordMatchType;
  negative: boolean;
  status: 'enabled' | 'paused';
  cpc_bid_micros: number | null;
  manual_bidding: boolean;
};

type DayFigures = {
  date: string;
  impressions: number;
  clicks: number;
  cost_micros: number;
  conversions: number;
  conversion_value_micros: number;
};

/** One keyword's figures on one day. */
export type KeywordDay = DayFigures & {
  campaign_id: string;
  ad_group_external_id: string;
  criterion_id: string;
};

export type SearchTermStatus = 'added' | 'excluded' | 'added_excluded' | 'none';

/** One search's figures in one ad group on one day. The term is text people typed. */
export type SearchTermDay = DayFigures & {
  campaign_id: string;
  ad_group_external_id: string;
  search_term: string;
  status: SearchTermStatus;
};

export interface KeywordDataRepository {
  /** Makes the organization's stored ad groups and keywords exactly these. */
  replaceSnapshot(
    organizationId: string,
    snapshot: { adGroups: StoredAdGroup[]; keywords: StoredKeyword[] },
    syncedAt: string,
  ): Promise<void>;
  /** The stored ad groups and keywords, and when they were copied (null: never). */
  snapshot(organizationId: string): Promise<{
    adGroups: StoredAdGroup[];
    keywords: StoredKeyword[];
    syncedAt: string | null;
  }>;
  hasKeywordDays(organizationId: string): Promise<boolean>;
  /**
   * Makes the stored days from `from` to `to` exactly `rows`, and removes days before
   * `keepFrom`. Safe to repeat.
   */
  replaceKeywordDays(
    organizationId: string,
    range: { from: string; to: string; keepFrom: string },
    rows: KeywordDay[],
    syncedAt: string,
  ): Promise<void>;
  listKeywordDaysSince(organizationId: string, from: string): Promise<KeywordDay[]>;
  hasSearchTermDays(organizationId: string): Promise<boolean>;
  /** As `replaceKeywordDays`, for search terms. */
  replaceSearchTermDays(
    organizationId: string,
    range: { from: string; to: string; keepFrom: string },
    rows: SearchTermDay[],
    syncedAt: string,
  ): Promise<void>;
  listSearchTermDaysSince(organizationId: string, from: string): Promise<SearchTermDay[]>;
}

/** A campaign's type, bidding strategy and serving status as Google Ads reports them. */
export type StoredCampaignState = {
  campaign_id: string;
  channel_type: string | null;
  bidding_strategy_type: string | null;
  primary_status: string | null;
  primary_status_reasons: string[];
};

/** A conversion action: something the account counts as a result. */
export type StoredConversionAction = {
  external_id: string;
  name: string;
  status: string;
  type: string | null;
  category: string | null;
  primary_for_goal: boolean;
  include_in_conversions: boolean;
  last_conversion_date: string | null;
  last_tag_seen_date: string | null;
};

/** One of Google's open recommendations. Budgets only for budget recommendations. */
export type StoredRecommendation = {
  resource_name: string;
  type: string;
  campaign_id: string | null;
  current_budget_micros: number | null;
  recommended_budget_micros: number | null;
};

/**
 * Whether Google lets the account show ads, and its account budget when it has one (monthly
 * invoicing). Google does not report a prepaid balance, so there is none here.
 */
export type StoredAccountStatus = {
  /** Google's CustomerStatus (ENABLED, SUSPENDED, CANCELED, CLOSED); null: not read. */
  account_status: string | null;
  /** The running account budget's spending limit; null: no budget, or no limit. */
  budget_limit_micros: number | null;
  /** What Google has served against that budget; null with no limit. */
  budget_served_micros: number | null;
  synced_at: string;
};

export interface AccountSignalRepository {
  /** Replaces what is stored about the connection's account itself. */
  saveAccountStatus(
    organizationId: string,
    connectionId: string,
    status: Omit<StoredAccountStatus, 'synced_at'>,
    syncedAt: string,
  ): Promise<void>;
  /** The organization's Google Ads account status as last copied (null: never). */
  accountStatus(organizationId: string): Promise<StoredAccountStatus | null>;
  /** Each replaces the organization's stored rows of that kind with `rows`. */
  replaceCampaignStates(
    organizationId: string,
    rows: StoredCampaignState[],
    syncedAt: string,
  ): Promise<void>;
  replaceConversionActions(
    organizationId: string,
    connectionId: string,
    rows: StoredConversionAction[],
    syncedAt: string,
  ): Promise<void>;
  replaceRecommendations(
    organizationId: string,
    connectionId: string,
    rows: StoredRecommendation[],
    syncedAt: string,
  ): Promise<void>;
  /** Everything stored, and when the conversion actions were last copied (null: never). */
  list(organizationId: string): Promise<{
    campaignStates: StoredCampaignState[];
    conversionActions: StoredConversionAction[];
    recommendations: StoredRecommendation[];
    conversionActionsSyncedAt: string | null;
  }>;
}

/** A campaign plan as stored; `organization_id` stays in the API. */
export type StoredCampaignPlan = CampaignPlan & { organization_id: string };
export type NewCampaignPlan = Pick<
  StoredCampaignPlan,
  | 'organization_id'
  | 'brief'
  | 'product_id'
  | 'plan'
  | 'checks'
  | 'model'
  | 'created_by'
  | 'chat_id'
>;

export interface CampaignPlanRepository {
  create(plan: NewCampaignPlan): Promise<StoredCampaignPlan>;
  findById(id: string): Promise<StoredCampaignPlan | null>;
  /** The organization's plans that are not discarded (drafts, proposed, created), newest first. */
  listByOrganization(organizationId: string, limit: number): Promise<StoredCampaignPlan[]>;
  /**
   * The plans Autopilot wrote (no author) since `since`, discarded ones too: what it counts
   * its weekly number from, and which products it leaves alone for a while.
   */
  listAutopilotSince(
    organizationId: string,
    since: string,
  ): Promise<Array<{ product_id: string | null; status: string; created_at: string }>>;
  /** Marks a draft discarded; false when it was not a draft. */
  discard(id: string, at: string): Promise<boolean>;
  /**
   * Saves an owner's changes to a draft. `originalPlan` is the plan as AdNest wrote it, kept
   * on the first edit only (later edits leave the stored original alone). Null when the plan
   * is no longer a draft.
   */
  /**
   * Moves a plan to `state` if its status is one of `from`; null otherwise (it changed in
   * the meantime).
   */
  setState(
    id: string,
    state: {
      status: CampaignPlan['status'];
      approval_request_id?: string | null;
      google_resource_name?: string | null;
    },
    from: Array<CampaignPlan['status']>,
  ): Promise<StoredCampaignPlan | null>;
  saveEdit(
    id: string,
    edit: {
      plan: SearchCampaignPlan;
      checks: PlanChecks;
      originalPlan: SearchCampaignPlan;
      editedAt: string;
      editedBy: string;
    },
  ): Promise<StoredCampaignPlan | null>;
}

export type LandingPageRow = { campaign_id: string; url: string };

export interface CampaignLandingPageRepository {
  /** Makes the organization's stored pages exactly `rows`. */
  replaceAll(organizationId: string, rows: LandingPageRow[], syncedAt: string): Promise<void>;
  listByOrganization(organizationId: string): Promise<LandingPageRow[]>;
}

export interface ProductMappingRepository {
  /** Makes the organization's stored links exactly `links`. */
  replaceAll(organizationId: string, links: ProductLink[], refreshedAt: string): Promise<void>;
  /** Every link of the organization, strongest first. */
  listByOrganization(organizationId: string): Promise<ProductLink[]>;
}

/** An ad draft as stored. `concept_name` is added by the service from the library. */
export type StoredAdDraft = Omit<AdDraft, 'concept_name'> & { organization_id: string };
export type NewAdDraft = Omit<
  StoredAdDraft,
  'id' | 'status' | 'created_at' | 'approval_request_id' | 'google_resource_name'
>;

/** A draft's move to another state, e.g. proposed (with its request) or live (with its ad). */
export type AdDraftStateChange = {
  status: 'draft' | 'proposed' | 'live';
  approval_request_id?: string | null;
  google_resource_name?: string | null;
};

export interface AdDraftRepository {
  /** Stores the drafts. Returns them as stored. */
  createMany(drafts: NewAdDraft[]): Promise<StoredAdDraft[]>;
  /** The organization's drafts not discarded (draft, proposed, live), newest first. */
  listByOrganization(
    organizationId: string,
    { campaignId, limit }: { campaignId?: string; limit: number },
  ): Promise<StoredAdDraft[]>;
  findById(id: string): Promise<StoredAdDraft | null>;
  /**
   * The drafts Autopilot wrote (no author) since `since`, discarded ones too: what it counts
   * its weekly number from, and which campaigns it leaves alone for a while.
   */
  listAutopilotSince(
    organizationId: string,
    since: string,
  ): Promise<Array<{ campaign_id: string; created_at: string }>>;
  /** Marks a draft discarded, only if it still is a draft; null if it no longer is. */
  discard(id: string, discardedAt: string): Promise<StoredAdDraft | null>;
  /** The concepts of the campaign's most recent drafts (discarded ones too), newest first. */
  recentConcepts(campaignId: string, limit: number): Promise<string[]>;
  /**
   * Moves a draft to another state, only if it is in one of `from`; null if it is not
   * (someone else moved it first).
   */
  setState(
    id: string,
    change: AdDraftStateChange,
    from: Array<StoredAdDraft['status']>,
  ): Promise<StoredAdDraft | null>;
}

/** A landing-page draft as stored. */
export type StoredLandingPage = {
  id: string;
  organization_id: string;
  product_id: string;
  concept: string;
  content: PageContent;
  target_url: string;
  status: 'draft' | 'discarded';
  model: string;
  created_by: string | null;
  /** The AI chat it was written in. */
  chat_id?: string | null;
  created_at: string;
};
export type NewLandingPage = Omit<StoredLandingPage, 'id' | 'status' | 'created_at'>;

export interface LandingPageRepository {
  createMany(pages: NewLandingPage[]): Promise<StoredLandingPage[]>;
  /** The organization's pages not discarded, newest first. */
  listByOrganization(organizationId: string, limit: number): Promise<StoredLandingPage[]>;
  findById(id: string): Promise<StoredLandingPage | null>;
  /** Marks a page discarded, only if it still is a draft; null if not. */
  discard(id: string, discardedAt: string): Promise<StoredLandingPage | null>;
}

/** An attempt to apply an approved change in an ad platform, as it starts. */
export type NewChangeAction = {
  organization_id: string;
  approval_request_id: string;
  campaign_id: string | null;
  kind: string;
  provider: 'google_ads';
  executed_by: string | null;
  started_at: string;
};

/** How an attempt ended. `error` is a sentence for the customer. */
export type ChangeActionResult = {
  status: 'succeeded' | 'failed';
  already_applied: boolean | null;
  verified: boolean;
  previous_state: Record<string, unknown> | null;
  request: unknown[] | null;
  error: string | null;
  finished_at: string;
};

/**
 * The record of every attempt to apply an approved change, and the lock that lets only one
 * attempt per request run at a time. Rows are never deleted; a finished row never changes.
 */
export interface ChangeActionRepository {
  /**
   * Records that an attempt is starting, unless one for the same request is still running.
   * An attempt that started before `staleBefore` and never finished (a crash) is marked
   * abandoned first. Returns the new attempt's id, or null when another is running.
   */
  begin(action: NewChangeAction, staleBefore: string): Promise<string | null>;
  finish(id: string, result: ChangeActionResult): Promise<void>;
  /** Whether an attempt for this request started after `staleBefore` and is still running. */
  hasRunning(approvalRequestId: string, staleBefore: string): Promise<boolean>;
  /** The attempts for these requests, only within the organization, newest first. */
  listByRequests(
    organizationId: string,
    approvalRequestIds: string[],
  ): Promise<Array<ChangeAttempt & { approval_request_id: string }>>;
}

/** Profile picture files (Supabase Storage, the avatars bucket). */
export interface AvatarFileStore {
  /** Stores a new file. Never overwrites: every picture gets a new path. */
  upload(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  remove(path: string): Promise<void>;
}

/** Supabase Auth admin operations the API needs. */
export interface AuthAdmin {
  /** Blocks or restores sign-in and token refresh for a user. */
  setBanned(userId: string, banned: boolean): Promise<void>;
  /**
   * Creates the auth user and emails them a link to `redirectTo`, where they choose a password.
   * Returns the new user's id. Throws EmailAlreadyRegisteredError if the email is taken,
   * InviteEmailRejectedError if the address is refused, and InviteEmailRateLimitedError
   * if the email send limit is reached. No account is created in any of those cases.
   */
  inviteUser(input: { email: string; fullName?: string; redirectTo: string }): Promise<string>;
  /**
   * Deletes the auth user for good; the database removes their profile with it (`on delete
   * cascade`). A user who is already gone counts as deleted.
   */
  deleteUser(userId: string): Promise<void>;
}

/** What is written to an organization's subscription row. */
export type SubscriptionWrite = Omit<Subscription, 'organization_id' | 'updated_at'>;
export type NewEntitlementOverride = Omit<EntitlementOverride, 'id' | 'created_at'>;

/**
 * Plans and admin exceptions (`organization_subscriptions`, `entitlement_overrides`).
 * Written by admins through the API today, by billing later; read by the entitlement check.
 */
export interface SubscriptionRepository {
  findByOrganization(organizationId: string): Promise<Subscription | null>;
  upsert(organizationId: string, row: SubscriptionWrite): Promise<Subscription>;
  /** Every organization's subscription row. Admin only. */
  listAll(): Promise<Subscription[]>;
  /** The organization's overrides, oldest first (at most 200). */
  listOverrides(organizationId: string): Promise<EntitlementOverride[]>;
  createOverride(override: NewEntitlementOverride): Promise<EntitlementOverride>;
  /** Removes one of the organization's overrides; false when it has no such override. */
  deleteOverride(organizationId: string, id: string): Promise<boolean>;
}

/** One limit a reservation must stay within. `features` null: every feature counts. */
export type UsageCheck = {
  key: LimitKey;
  limit: number;
  features: readonly UsageFeature[] | null;
};

export type UsageReservation = { id: string } | { refused: LimitKey; used: number; limit: number };

/** The usage ledger (`usage_events`). */
export interface UsageRepository {
  /**
   * Atomically checks every limit and, when all allow it, reserves `units`. Usage is what
   * was counted or is still reserved since `period_start`. One organization's
   * reservations wait for each other, so simultaneous requests cannot pass a limit.
   */
  reserve(input: {
    organization_id: string;
    feature: UsageFeature;
    units: number;
    period_start: string;
    checks: UsageCheck[];
    requested_by: string | null;
    expires_at: string;
  }): Promise<UsageReservation>;
  /** Settles a reservation; a reservation already settled is left as it is. */
  settle(id: string, status: 'counted' | 'released'): Promise<void>;
  /** Units counted since `from`, by feature. */
  countedSince(
    organizationId: string,
    from: string,
  ): Promise<Partial<Record<UsageFeature, number>>>;
  /** Every organization's settled units since `from`. Admin only. */
  summarySince(
    from: string,
  ): Promise<
    Array<{ feature: string; status: 'reserved' | 'counted' | 'released'; units: number }>
  >;
}

export type SubscriptionChange = {
  organization_id: string;
  source: 'admin';
  from_plan: PlanId | null;
  to_plan: PlanId;
  from_status: string | null;
  to_status: string;
  direction: 'new' | 'upgrade' | 'downgrade' | 'status';
  changed_by: string | null;
  created_at?: string;
};

export interface SubscriptionChangeRepository {
  insert(change: SubscriptionChange): Promise<void>;
  /** Newest first. */
  listSince(from: string): Promise<Array<SubscriptionChange & { created_at: string }>>;
}

export type LimitEvent = {
  organization_id: string;
  kind: 'limit_refused' | 'ad_spend_over_plan';
  limit_key: LimitKey;
  used: number;
  limit_value: number | null;
  period_start: string;
};

export interface LimitEventRepository {
  insert(event: LimitEvent): Promise<void>;
  /** Ad spend crossing: recorded once per organization, limit and period. True when new. */
  insertOnce(event: LimitEvent): Promise<boolean>;
  listSince(from: string): Promise<Array<LimitEvent & { created_at: string }>>;
}

/** A row of `shopify_store_log`: a store address an organization has connected. */
export type ShopifyStoreLogRow = {
  id: string;
  organization_id: string;
  shop: string;
  first_connected_at: string;
  last_connected_at: string;
  times_connected: number;
  last_connected_by: string | null;
  disconnected_at: string | null;
};

/** The Shopify store log (admins read it; written after Shopify confirms a store). */
/** What is stored about a TikTok grant when it is made; the tokens are not part of it. */
export type NewTikTokGrant = Pick<
  TikTokGrant,
  | 'connection_id'
  | 'granted_by'
  | 'scopes'
  | 'access_token_expires_at'
  | 'has_refresh_token'
  | 'refresh_token_expires_at'
> & { organization_id: string };

/** Something TikTok's API refused, as it is kept: a sentence for the customer and TikTok's code. */
export type TikTokApiFailure = { message: string; code: number | null; at: string };

/** TikTok grants and the ad accounts they reach (tables tiktok_grants, tiktok_ad_accounts). */
export interface TikTokAccountRepository {
  /**
   * Stores a new grant for its connection, replacing an earlier one, and makes the
   * connection's ad accounts exactly these: new ones added as connected, ones no longer
   * reached removed, ones kept set back to connected with their error cleared.
   */
  saveGrant(grant: NewTikTokGrant, advertiserIds: string[], at: string): Promise<void>;
  findGrant(organizationId: string): Promise<TikTokGrant | null>;
  listAccounts(organizationId: string): Promise<TikTokAdAccount[]>;
  /** A sync of one ad account finished: connected, its error cleared. */
  markSynced(connectionId: string, advertiserId: string, at: string): Promise<void>;
  /** TikTok refused something for one ad account: its status becomes error. */
  recordAccountError(
    connectionId: string,
    advertiserId: string,
    failure: TikTokApiFailure,
  ): Promise<void>;
  /** TikTok refused something for the grant as a whole (the token, the app). */
  recordGrantError(connectionId: string, failure: TikTokApiFailure): Promise<void>;
  /** Removes the grant and its ad accounts (also done by the database with the connection). */
  deleteByConnection(connectionId: string): Promise<void>;
}

/** What AdNest keeps about a Meta sign-in beside its connection (table meta_grants). */
export type MetaGrant = {
  connection_id: string;
  organization_id: string;
  /** The AdNest user who signed in to Meta. */
  granted_by: string | null;
  /** The app-scoped Meta user id of whoever signed in; null on grants saved before it was kept. */
  meta_user_id: string | null;
  granted_scopes: string[];
  declined_scopes: string[];
  access_token_expires_at: string | null;
  last_error: string | null;
  last_error_code: number | null;
  last_error_at: string | null;
  granted_at: string;
  updated_at: string;
};

export type NewMetaGrant = Pick<
  MetaGrant,
  | 'connection_id'
  | 'organization_id'
  | 'granted_by'
  | 'meta_user_id'
  | 'granted_scopes'
  | 'declined_scopes'
  | 'access_token_expires_at'
>;

/** Something Meta refused, as it is kept: a sentence for the customer and Meta's code. */
export type MetaApiFailure = { message: string; code: number | null; at: string };

/** Meta sign-ins (table meta_grants); the token itself is encrypted in the connection. */
export interface MetaGrantRepository {
  /** Stores a new sign-in for its connection, replacing an earlier one (error cleared). */
  save(grant: NewMetaGrant, at: string): Promise<void>;
  find(organizationId: string): Promise<MetaGrant | null>;
  /** Every grant a Meta user signed in for, in any organization. */
  findByMetaUserId(metaUserId: string): Promise<MetaGrant[]>;
  recordError(connectionId: string, failure: MetaApiFailure): Promise<void>;
  clearError(connectionId: string, at: string): Promise<void>;
  /** Also done by the database with the connection. */
  deleteByConnection(connectionId: string): Promise<void>;
}

/** A data deletion request Meta sent (table meta_data_deletion_requests); nothing about the person. */
export type MetaDataDeletionRequest = {
  confirmation_code: string;
  status: 'completed';
  connections_deleted: number;
  requested_at: string;
  completed_at: string | null;
};

export interface MetaDataDeletionRepository {
  insert(request: MetaDataDeletionRequest): Promise<void>;
  find(confirmationCode: string): Promise<MetaDataDeletionRequest | null>;
}

/** One Stripe balance transaction, as stored. Amounts in the currency's smallest unit. */
export type NewStripeTransaction = {
  transaction_id: string;
  /** Stripe's reporting_category. */
  category: string;
  currency: string;
  amount_minor: number;
  fee_minor: number;
  /** Left out when it could not be read: what is stored then stays. The same for a whole call. */
  subscription_id?: string | null;
  customer_id: string | null;
  occurred_at: string;
};

export type NewStripeSubscription = {
  subscription_id: string;
  status: string;
  started_at: string;
};

/** One row of the stripe_revenue function: a UTC day, or the whole period (day null). */
export type StripeRevenueRow = {
  day: string | null;
  currency: string;
  payments: number;
  customers: number;
  gross_minor: number;
  refunds_minor: number;
  disputes_minor: number;
  fees_minor: number;
  net_minor: number;
  subscription_minor: number;
};

/**
 * An organization's copied Stripe data (tables stripe_transactions and stripe_subscriptions).
 * It goes with its connection: the database refuses rows for one that is gone.
 */
export interface StripeRepository {
  /** Adds the transactions, or updates those already stored. Written in the order given. */
  upsertTransactions(
    connection: Pick<Connection, 'id' | 'organization_id'>,
    transactions: NewStripeTransaction[],
    syncedAt: string,
  ): Promise<void>;
  /** When the newest stored transaction happened; null with none. */
  latestTransactionAt(organizationId: string): Promise<string | null>;
  upsertSubscriptions(
    connection: Pick<Connection, 'id' | 'organization_id'>,
    subscriptions: NewStripeSubscription[],
    syncedAt: string,
  ): Promise<void>;
  /** Removes the subscriptions that were last synced before `syncedBefore`. */
  deleteStaleSubscriptions(organizationId: string, syncedBefore: string): Promise<void>;
  countActiveSubscriptions(organizationId: string): Promise<number>;
  /** Figures from `from` up to (not including) `to`, per day and currency and in total. */
  revenue(organizationId: string, from: string, to: string): Promise<StripeRevenueRow[]>;
}

export interface ShopifyStoreLogRepository {
  /** Adds the store, or counts one more connection and clears its disconnection. */
  recordConnected(entry: {
    organization_id: string;
    shop: string;
    connected_by: string;
    at: string;
  }): Promise<void>;
  recordDisconnected(organizationId: string, shop: string, at: string): Promise<void>;
  /** Deletes the store's rows (shop/redact), except the one of `keepOrganizationId`. */
  deleteByShop(shop: string, keepOrganizationId?: string): Promise<void>;
  /** Most recently connected first. */
  list(page: PaginationQuery): Promise<Page<ShopifyStoreLogRow>>;
}

export type AutopilotSettingsWrite = Omit<AutopilotSettings, 'updated_at'>;

/** What an owner lets Autopilot write (`autopilot_writing_settings`). No row: nothing. */
export interface AutopilotWritingRepository {
  find(organizationId: string): Promise<AutopilotWriting | null>;
  upsert(
    organizationId: string,
    settings: AutopilotWriting,
    updatedBy: string,
  ): Promise<AutopilotWriting>;
}

/**
 * Whether Autopilot may delete wasteful campaigns, and which campaigns AdNest AI and Autopilot
 * may pick (`autopilot_removal_settings`). No row: never, and only AdNest's own.
 */
export interface AutopilotRemovalRepository {
  find(organizationId: string): Promise<AutopilotRemoval | null>;
  upsert(
    organizationId: string,
    settings: AutopilotRemoval,
    updatedBy: string,
  ): Promise<AutopilotRemoval>;
}

/** Whether an organization's owners get the approval email, and when the last one went. */
export type ApprovalEmailSettings = { enabled: boolean; last_sent_at: string | null };

/** `approval_email_settings`. No row means on, never sent. */
export interface ApprovalEmailRepository {
  find(organizationId: string): Promise<ApprovalEmailSettings | null>;
  setEnabled(
    organizationId: string,
    enabled: boolean,
    updatedBy: string,
  ): Promise<ApprovalEmailSettings>;
  /**
   * Marks an email as being sent at `now`, but only if none was sent since `olderThan`.
   * False when another worker took it first.
   */
  claim(organizationId: string, olderThan: string, now: string): Promise<boolean>;
  /** Puts the last-sent time back after an email that was claimed could not be sent. */
  restore(organizationId: string, lastSentAt: string | null): Promise<void>;
}

/** An owner's Autopilot limits (`autopilot_settings`). */
export interface AutopilotSettingsRepository {
  find(organizationId: string): Promise<AutopilotSettings | null>;
  upsert(organizationId: string, settings: AutopilotSettingsWrite): Promise<AutopilotSettings>;
}

/** A connection an owner allowed (`oauth_grants`). Kept once ended, with `revoked_at`. */
export type StoredOAuthGrant = {
  id: string;
  organization_id: string;
  client_id: string;
  authorized_by: string | null;
  scopes: string[];
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};

export type NewOAuthGrant = {
  /** Chosen by the API, so the code that made it can name it in the same statement. */
  id: string;
  organization_id: string;
  client_id: string;
  authorized_by: string;
  scopes: string[];
};

/** `oauth_grants`. */
export interface OAuthGrantRepository {
  create(grant: NewOAuthGrant): Promise<StoredOAuthGrant>;
  /** Ended ones too: the caller decides what an ended connection means. */
  findById(id: string): Promise<StoredOAuthGrant | null>;
  /** The organization's connections that are not ended, newest first. */
  listActive(organizationId: string): Promise<StoredOAuthGrant[]>;
  /**
   * Ends one connection. False when the organization has no such connection that is still
   * active. `revokedBy` is null when no person did it (Zapier, or a token used twice).
   */
  revoke(
    organizationId: string,
    id: string,
    revokedBy: string | null,
    at: string,
  ): Promise<boolean>;
  /** Ends every active connection of the organization. Returns their ids. */
  revokeAll(organizationId: string, revokedBy: string, at: string): Promise<string[]>;
  touch(id: string, at: string): Promise<void>;
}

/** A one-time authorization code (`oauth_authorization_codes`); only its hash is stored. */
export type NewOAuthCode = {
  /** SHA-256 of the code, hex. */
  code_hash: string;
  organization_id: string;
  user_id: string;
  client_id: string;
  redirect_uri: string;
  scopes: string[];
  code_challenge: string | null;
  expires_at: string;
};

export type StoredOAuthCode = Omit<NewOAuthCode, 'code_hash'> & {
  used_at: string | null;
  /** The connection the code made, once it was used. */
  grant_id: string | null;
};

export interface OAuthCodeRepository {
  create(code: NewOAuthCode): Promise<void>;
  findByHash(codeHash: string): Promise<StoredOAuthCode | null>;
  /**
   * Takes the code, in one statement: true for exactly one caller, and only while the code
   * is unused and not expired at `now`. Records the connection it is about to make.
   */
  consume(codeHash: string, grantId: string, now: string): Promise<boolean>;
  /** Housekeeping: removes codes that expired before `before`. */
  deleteExpired(before: string): Promise<void>;
}

/** An access or refresh token (`oauth_tokens`); only its hash is stored. */
export type NewOAuthToken = {
  grant_id: string;
  kind: 'access' | 'refresh';
  /** SHA-256 of the whole token, hex. */
  token_hash: string;
  /** Null for a refresh token. */
  expires_at: string | null;
};

export type StoredOAuthToken = {
  id: string;
  grant_id: string;
  kind: 'access' | 'refresh';
  expires_at: string | null;
  superseded_at: string | null;
};

export interface OAuthTokenRepository {
  create(tokens: NewOAuthToken[]): Promise<void>;
  findByHash(tokenHash: string): Promise<StoredOAuthToken | null>;
  /**
   * Marks a refresh token as used, once: true for the caller that did it, false when it
   * already was (its first `superseded_at` is kept).
   */
  supersede(id: string, at: string): Promise<boolean>;
  /** Removes every token of these connections (they were ended). */
  deleteByGrants(grantIds: string[]): Promise<void>;
  /** Housekeeping: removes a connection's access tokens that expired before `before`. */
  deleteExpired(grantId: string, before: string): Promise<void>;
}

/** An event from another tool as it is stored (`external_events`). */
export type NewExternalEvent = Omit<ExternalEvent, 'id' | 'received_at' | 'has_customer'> & {
  organization_id: string;
  /** The connection it arrived with. */
  oauth_grant_id: string | null;
  /** A salted one-way hash of the sending tool's customer id; never the id. */
  customer_hash: string | null;
  gclid: string | null;
  google_campaign_id: string | null;
};

/** What the summary of an organization's events needs from each. */
export type ExternalEventFacts = Pick<
  ExternalEvent,
  'type' | 'currency' | 'amount_micros' | 'attribution'
>;

export interface ExternalEventRepository {
  /**
   * Stores the event unless the organization already has one with the same source_app and
   * external_id: then nothing changes and the stored one comes back with `duplicate` true.
   */
  insert(event: NewExternalEvent): Promise<{ event: ExternalEvent; duplicate: boolean }>;
  /** Newest received first. */
  listByOrganization(organizationId: string, page: PaginationQuery): Promise<Page<ExternalEvent>>;
  latestReceivedAt(organizationId: string): Promise<string | null>;
  /** Every event received since `since` (an ISO time). */
  listSince(organizationId: string, since: string): Promise<ExternalEventFacts[]>;
}

export type Repositories = {
  oauthGrants: OAuthGrantRepository;
  oauthCodes: OAuthCodeRepository;
  oauthTokens: OAuthTokenRepository;
  externalEvents: ExternalEventRepository;
  profiles: ProfileRepository;
  organizations: OrganizationRepository;
  auditLog: AuditLogRepository;
  budgets: BudgetRepository;
  businessProfiles: BusinessProfileRepository;
  campaigns: CampaignRepository;
  approvals: ApprovalRepository;
  connections: ConnectionRepository;
  products: ProductRepository;
  aiRuns: AiRunRepository;
  aiContexts: AiContextRepository;
  aiChat: AiChatRepository;
  knowledgeEmbeddings: KnowledgeEmbeddingRepository;
  jobs: JobRepository;
  syncRuns: SyncRunRepository;
  metricsDaily: MetricsDailyRepository;
  changeActions: ChangeActionRepository;
  productVariants: ProductVariantRepository;
  orders: OrderRepository;
  productMetricsDaily: ProductMetricsDailyRepository;
  keywordData: KeywordDataRepository;
  accountSignals: AccountSignalRepository;
  campaignPlans: CampaignPlanRepository;
  campaignLandingPages: CampaignLandingPageRepository;
  productMappings: ProductMappingRepository;
  adDrafts: AdDraftRepository;
  landingPages: LandingPageRepository;
  subscriptions: SubscriptionRepository;
  usage: UsageRepository;
  subscriptionChanges: SubscriptionChangeRepository;
  limitEvents: LimitEventRepository;
  autopilotSettings: AutopilotSettingsRepository;
  autopilotWriting: AutopilotWritingRepository;
  autopilotRemoval: AutopilotRemovalRepository;
  approvalEmails: ApprovalEmailRepository;
  shopifyStores: ShopifyStoreLogRepository;
  tiktokAccounts: TikTokAccountRepository;
  metaGrants: MetaGrantRepository;
  metaDataDeletions: MetaDataDeletionRepository;
  stripe: StripeRepository;
  avatarFiles: AvatarFileStore;
  authAdmin: AuthAdmin;
};
