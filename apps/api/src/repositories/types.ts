import type {
  AuditLogEntry,
  OrgRole,
  NewAuditLogEntry,
  Organization,
  PaginationQuery,
  Profile,
  Role,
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

/** Supabase Auth admin operations the API needs. */
export interface AuthAdmin {
  /** Blocks or restores sign-in and token refresh for a user. */
  setBanned(userId: string, banned: boolean): Promise<void>;
  /**
   * Creates the auth user and emails them a link to `redirectTo`, where they choose a password.
   * Returns the new user's id. Throws EmailAlreadyRegisteredError if the email is taken.
   */
  inviteUser(input: { email: string; fullName?: string; redirectTo: string }): Promise<string>;
}

export type Repositories = {
  profiles: ProfileRepository;
  organizations: OrganizationRepository;
  auditLog: AuditLogRepository;
  authAdmin: AuthAdmin;
};
