import type {
  AuditLogEntry,
  NewAuditLogEntry,
  Organization,
  PaginationQuery,
  Profile,
  Role,
} from '@adnest/shared';

export type Page<T> = { data: T[]; total: number };

export interface ProfileRepository {
  findById(id: string): Promise<Profile | null>;
  list(page: PaginationQuery): Promise<Page<Profile>>;
  update(id: string, patch: { role?: Role; disabled_at?: string | null }): Promise<Profile>;
}

export interface OrganizationRepository {
  findById(id: string): Promise<Organization | null>;
  list(page: PaginationQuery): Promise<Page<Organization>>;
}

export interface AuditLogRepository {
  insert(entry: NewAuditLogEntry): Promise<void>;
  list(page: PaginationQuery): Promise<Page<AuditLogEntry>>;
}

/** Supabase Auth admin operations the API needs. */
export interface AuthAdmin {
  /** Blocks or restores sign-in and token refresh for a user. */
  setBanned(userId: string, banned: boolean): Promise<void>;
}

export type Repositories = {
  profiles: ProfileRepository;
  organizations: OrganizationRepository;
  auditLog: AuditLogRepository;
  authAdmin: AuthAdmin;
};
