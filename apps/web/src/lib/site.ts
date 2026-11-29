import { env } from '@/config/env';

/** Facts about the site that several pages repeat. Change them here, not in the pages. */
export const SITE_NAME = 'AdNest';

/** Where people can write to. Set VITE_SUPPORT_EMAIL; until then the pages say so plainly. */
export const SUPPORT_EMAIL: string | null = env.VITE_SUPPORT_EMAIL ?? null;

/** When the Privacy Policy and Terms were last changed. Update it with every edit to them. */
export const LEGAL_UPDATED = 'November 28, 2026';

/** The pages every header and footer links to. */
export const SITE_LINKS = [
  { to: '/about', label: 'About' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/privacy', label: 'Privacy' },
  { to: '/terms', label: 'Terms' },
  { to: '/contact', label: 'Contact' },
] as const;
