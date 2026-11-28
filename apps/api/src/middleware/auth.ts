import type { RequestHandler } from 'express';
import { accountDisabled, unauthorized } from '../lib/errors';
import type { TokenVerifier } from '../lib/tokenVerifier';
import type { ProfileRepository } from '../repositories/types';

type Deps = {
  verifyToken: TokenVerifier;
  profiles: Pick<ProfileRepository, 'findById'>;
};

function readBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token, ...rest] = header.trim().split(/\s+/);
  if (scheme?.toLowerCase() !== 'bearer' || !token || rest.length > 0) return null;
  return token;
}

/**
 * Verifies the Supabase access token, loads the caller's profile and role from the
 * database (never from the token), and attaches it to `req.user`.
 */
export function createAuthMiddleware({ verifyToken, profiles }: Deps): RequestHandler {
  return async (req, _res, next) => {
    const token = readBearerToken(req.headers.authorization);
    if (!token) throw unauthorized('Missing bearer token');

    let userId: string;
    try {
      ({ userId } = await verifyToken(token));
    } catch {
      throw unauthorized('Invalid or expired token');
    }

    const profile = await profiles.findById(userId);
    if (!profile) throw unauthorized('No profile exists for this user');
    if (profile.disabled_at) throw accountDisabled();

    req.user = {
      id: profile.id,
      email: profile.email,
      fullName: profile.full_name,
      role: profile.role,
      organizationId: profile.organization_id,
      orgRole: profile.org_role,
    };
    next();
  };
}
