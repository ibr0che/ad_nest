import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { OAUTH_ACCESS_TOKEN_PREFIX, OAUTH_REFRESH_TOKEN_PREFIX } from '@adnest/shared';

/** 32 random bytes in base64url: 43 characters. */
const RANDOM = '[A-Za-z0-9_-]{43}';
const ACCESS_SHAPE = new RegExp(`^${OAUTH_ACCESS_TOKEN_PREFIX}${RANDOM}$`);
const REFRESH_SHAPE = new RegExp(`^${OAUTH_REFRESH_TOKEN_PREFIX}${RANDOM}$`);
const CODE_SHAPE = new RegExp(`^${RANDOM}$`);

/**
 * SHA-256 of a code or token, hex. Only this is stored, and a code or token is found again
 * by it, so there is no comparison of stored secrets to time.
 */
export function hashSecret(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

const random = () => randomBytes(32).toString('base64url');

/** A new value and its hash. The value leaves AdNest once and is never stored. */
const made = (value: string) => ({ value, hash: hashSecret(value) });
export const generateAuthorizationCode = () => made(random());
export const generateAccessToken = () => made(`${OAUTH_ACCESS_TOKEN_PREFIX}${random()}`);
export const generateRefreshToken = () => made(`${OAUTH_REFRESH_TOKEN_PREFIX}${random()}`);

/** Whether a value has the shape AdNest gives one (so it is worth looking up). */
export const looksLikeAccessToken = (value: string) => ACCESS_SHAPE.test(value);
export const looksLikeRefreshToken = (value: string) => REFRESH_SHAPE.test(value);
export const looksLikeAuthorizationCode = (value: string) => CODE_SHAPE.test(value);

/**
 * Whether two secrets are the same, in a time that does not depend on where they differ:
 * their hashes are compared, so the lengths never matter either.
 */
export function sameSecret(a: string, b: string): boolean {
  return timingSafeEqual(
    createHash('sha256').update(a, 'utf8').digest(),
    createHash('sha256').update(b, 'utf8').digest(),
  );
}

/** PKCE S256 (RFC 7636): the challenge that belongs to a verifier. */
export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}
