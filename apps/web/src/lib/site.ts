import { env } from '@/config/env';

/** Facts about the site that several pages repeat. Change them here, not in the pages. */
export const SITE_NAME = 'AdNest';

/** AdNest's published contact address (the owner, 2026-11-30). */
export const DEFAULT_SUPPORT_EMAIL = 'contact@adnesthub.com';

/**
 * Where people can write to: the Contact page, the policies and Plan & usage.
 * VITE_SUPPORT_EMAIL overrides the default.
 */
export const SUPPORT_EMAIL: string | null = env.VITE_SUPPORT_EMAIL ?? DEFAULT_SUPPORT_EMAIL;

/** When each policy last changed. Update the date with every edit to that page. */
export const PRIVACY_UPDATED = 'December 4, 2026';
export const TERMS_UPDATED = 'December 3, 2026';

/** The pages every footer links to. `visitorsOnly`: not shown to someone signed in. */
export const SITE_LINKS: ReadonlyArray<{ to: string; label: string; visitorsOnly?: boolean }> = [
  { to: '/about', label: 'About' },
  { to: '/privacy', label: 'Privacy' },
  { to: '/data-deletion', label: 'Data deletion' },
  { to: '/terms', label: 'Terms' },
  { to: '/contact', label: 'Contact' },
];
