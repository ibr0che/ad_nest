import type { Profile } from '@adnest/shared';
import type { Repositories } from '../repositories/types';

/** Past this many people the cache starts again from empty, so it cannot grow without end. */
const MAX_ENTRIES = 5000;

/**
 * Remembers each caller's profile for a few seconds, for the sign-in check only, so a burst
 * of requests from one page costs one profile read instead of one per request. The token is
 * still verified on every request.
 *
 * What this costs: a change made to a profile somewhere other than this API process (the
 * database directly, or a second API instance) takes up to `ttlMs` to apply. Changes made
 * through this process apply at once: use the returned `repos`, whose writes forget the
 * person they change.
 *
 * Only an account that may sign in is remembered. "No profile" and "disabled" are always
 * read again.
 */
export function createProfileCache(
  repos: Repositories,
  ttlMs: number,
  now: () => number = Date.now,
) {
  const entries = new Map<string, { profile: Promise<Profile | null>; expires: number }>();

  function findById(id: string): Promise<Profile | null> {
    const cached = entries.get(id);
    if (cached && cached.expires > now()) return cached.profile;

    if (entries.size >= MAX_ENTRIES) entries.clear();
    // The promise is stored, so requests arriving together share one read.
    const profile = repos.profiles.findById(id);
    const entry = { profile, expires: now() + ttlMs };
    entries.set(id, entry);
    const forget = () => {
      if (entries.get(id) === entry) entries.delete(id);
    };
    profile.then((found) => {
      if (!found || found.disabled_at) forget();
    }, forget);
    return profile;
  }

  const cachedRepos: Repositories = {
    ...repos,
    profiles: {
      ...repos.profiles,
      async update(id, patch) {
        try {
          return await repos.profiles.update(id, patch);
        } finally {
          entries.delete(id);
        }
      },
    },
    authAdmin: {
      ...repos.authAdmin,
      // Deleting the auth user removes the profile; their still-valid token must stop at once.
      async deleteUser(id) {
        try {
          await repos.authAdmin.deleteUser(id);
        } finally {
          entries.delete(id);
        }
      },
    },
    organizations: {
      ...repos.organizations,
      // Deleting an organization changes every member's profile.
      async delete(id) {
        try {
          await repos.organizations.delete(id);
        } finally {
          entries.clear();
        }
      },
    },
  };

  return { findById, repos: cachedRepos };
}
