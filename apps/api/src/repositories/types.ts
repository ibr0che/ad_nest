import type {
  AiExchange,
  AiReview,
  AiSkippedSuggestion,
  ApprovalListQuery,
  ApprovalRequest,
  AuditLogEntry,
  BudgetSettings,
  Campaign,
  CampaignStatus,
  Connection,
  OrgRole,
  NewAuditLogEntry,
  Organization,
  PaginationQuery,
  Profile,
  Role,
  Product,
  SyncRun,
  UpdateBudgetSettingsInput,
} from '@adnest/shared';
import type { OrderFacts, VariantFacts } from '../metrics/business';

export type Page<T> = { data: T[]; total: number };

export type ProfilePatch = {
  role?: Role;
  disabled_at?: string | null;
  organization_id?: string | null;
  org_role?: OrgRole;
  full_name?: string;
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
  | 'requested_by'
>;

export type ApprovalDecision = {
  status: 'approved' | 'rejected';
  decided_by: string;
  decision_note: string | null;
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
>;

export interface ProductRepository {
  listByOrganization(organizationId: string, page: PaginationQuery): Promise<Page<Product>>;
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
  /** Adds or updates the orders; each order's lines are replaced by the ones given. */
  upsertMany(organizationId: string, orders: NewOrder[], syncedAt: string): Promise<void>;
  deleteBySource(organizationId: string, source: string): Promise<void>;
  /** The source's orders placed on or after `placedFrom`, with their lines. */
  listPlacedSince(
    organizationId: string,
    source: string,
    placedFrom: string,
  ): Promise<OrderFacts[]>;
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
};

export interface AiRunRepository {
  insert(run: NewAiRun): Promise<void>;
  /** The organization's most recent successful run for this purpose, if any. */
  findLatestReview(organizationId: string, purpose: string): Promise<AiReview | null>;
  /** The organization's successful typed requests for this purpose, newest first. */
  listRequests(organizationId: string, purpose: string, limit: number): Promise<AiExchange[]>;
}

export const JOB_KINDS = ['google_ads.sync', 'shopify.sync'] as const;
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
  /** Adds the job unless the organization already has one of this kind. */
  ensure(kind: JobKind, organizationId: string, runAt: string): Promise<void>;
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

/** An attempt to apply an approved change in an ad platform, as it starts. */
export type NewChangeAction = {
  organization_id: string;
  approval_request_id: string;
  campaign_id: string | null;
  kind: string;
  provider: 'google_ads';
  executed_by: string;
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
}

export type Repositories = {
  profiles: ProfileRepository;
  organizations: OrganizationRepository;
  auditLog: AuditLogRepository;
  budgets: BudgetRepository;
  campaigns: CampaignRepository;
  approvals: ApprovalRepository;
  connections: ConnectionRepository;
  products: ProductRepository;
  aiRuns: AiRunRepository;
  jobs: JobRepository;
  syncRuns: SyncRunRepository;
  metricsDaily: MetricsDailyRepository;
  changeActions: ChangeActionRepository;
  productVariants: ProductVariantRepository;
  orders: OrderRepository;
  authAdmin: AuthAdmin;
};
