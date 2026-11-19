import type {
  AuditLogEntry,
  BudgetSettings,
  OrgRole,
  NewAuditLogEntry,
  Organization,
  PaginationQuery,
  Profile,
  Role,
  UpdateBudgetSettingsInput,
} from '@adnest/shared';

export type Page<T> = { data: T[]; total: number };

export type ProfilePatch = {
  role?: Role;
  disabled_at?: string | null;
  organization_id?: string | null;
  org_role?: OrgRole;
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
  delete(id: string): Promise<void>;
}

export interface AuditLogRepository {
  insert(entry: NewAuditLogEntry): Promise<void>;
  list(page: PaginationQuery): Promise<Page<AuditLogEntry>>;
  listByOrganization(organizationId: string, page: PaginationQuery): Promise<Page<AuditLogEntry>>;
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
  authAdmin: AuthAdmin;
};
