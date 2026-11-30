import { env } from '@/config/env';

/** Facts about the site that several pages repeat. Change them here, not in the pages. */
export const SITE_NAME = 'AdNest';

/** Where people can write to. Set VITE_SUPPORT_EMAIL; until then the pages say so plainly. */
export const SUPPORT_EMAIL: string | null = env.VITE_SUPPORT_EMAIL ?? null;

/** When the Privacy Policy and Terms were last changed. Update it with every edit to them. */
export const LEGAL_UPDATED = 'November 28, 2026';

/**
 * The pages every footer links to. `visitorsOnly`: not shown to someone signed in (Pricing is
 * for visitors only; the owner's choice, 2026-11-30: customers see their plan in Settings).
 */
export const SITE_LINKS: ReadonlyArray<{ to: string; label: string; visitorsOnly?: boolean }> = [
  { to: '/about', label: 'About' },
  { to: '/pricing', label: 'Pricing', visitorsOnly: true },
  { to: '/privacy', label: 'Privacy' },
  { to: '/terms', label: 'Terms' },
  { to: '/contact', label: 'Contact' },
];
