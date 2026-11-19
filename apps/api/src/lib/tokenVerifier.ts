import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

export type VerifiedToken = { userId: string };
export type TokenVerifier = (token: string) => Promise<VerifiedToken>;

type Options = {
  /** Expected `iss` claim: `${SUPABASE_URL}/auth/v1`. */
  issuer: string;
  /** Resolves the public key for a token. */
  keys: JWTVerifyGetKey;
};

/**
 * Verifies a Supabase access token's signature, issuer, audience and expiry.
 * Rejects (throws) on any problem; callers treat every rejection as "unauthenticated".
 */
export function createTokenVerifier({ issuer, keys }: Options): TokenVerifier {
  return async (token) => {
    const { payload } = await jwtVerify(token, keys, {
      issuer,
      audience: 'authenticated',
      // Asymmetric only. Refuses HS256 tokens, so a leaked legacy secret cannot mint tokens.
      algorithms: ['ES256', 'RS256', 'EdDSA'],
    });
    if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
      throw new Error('Token has no subject');
    }
    return { userId: payload.sub };
  };
}

/** Verifier backed by the Supabase project's published signing keys (JWKS). */
export function createSupabaseTokenVerifier(supabaseUrl: string): TokenVerifier {
  const base = supabaseUrl.replace(/\/+$/, '');
  return createTokenVerifier({
    issuer: `${base}/auth/v1`,
    keys: createRemoteJWKSet(new URL(`${base}/auth/v1/.well-known/jwks.json`)),
  });
}
