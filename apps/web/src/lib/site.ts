import { env } from '@/config/env';

/** Facts about the site that several pages repeat. Change them here, not in the pages. */
export const SITE_NAME = 'AdNest';

/** AdNest's published contact address (the owner, 2026-11-30). */
export const DEFAULT_SUPPORT_EMAIL = 'contact@adnesthub.com';

/**
 * Where people can write to: the Contact page, the policies and Plan & billing.
 * VITE_SUPPORT_EMAIL overrides the default.
 */
export const SUPPORT_EMAIL: string | null = env.VITE_SUPPORT_EMAIL ?? DEFAULT_SUPPORT_EMAIL;

/** When the Privacy Policy and Terms were last changed. Update it with every edit to them. */
export const LEGAL_UPDATED = 'November 28, 2026';

/** The pages every footer links to. `visitorsOnly`: not shown to someone signed in. */
export const SITE_LINKS: ReadonlyArray<{ to: string; label: string; visitorsOnly?: boolean }> = [
  { to: '/about', label: 'About' },
  { to: '/privacy', label: 'Privacy' },
  { to: '/terms', label: 'Terms' },
  { to: '/contact', label: 'Contact' },
];
