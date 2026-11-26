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
  UpdateBudgetSettingsInput,
} from '@adnest/shared';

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
  authAdmin: AuthAdmin;
};
