import type { Role } from '@adnest/shared';

/** The authenticated caller, attached to `req.user` by the auth middleware. */
export type AuthUser = {
  id: string;
  email: string;
  fullName: string | null;
  role: Role;
  organizationId: string | null;
};
