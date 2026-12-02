import {
  BotIcon,
  BriefcaseBusinessIcon,
  Building2Icon,
  CreditCardIcon,
  PaletteIcon,
  PlugIcon,
  ShieldCheckIcon,
  UserRoundIcon,
} from '@/components/icons';
import type { ComponentType } from 'react';

/** Where Google Ads and Shopify are connected: a Settings section. */
export const CONNECTIONS_PATH = '/settings/connections';

export type SettingsSection = {
  /** The page's address under /settings. */
  path: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  group: 'Your account' | 'Organization';
  /** Shown only to someone in an organization (customers; never admins). */
  needsOrganization: boolean;
};

/** Every Settings page, in the order the Settings navigation lists them. */
export const SETTINGS_SECTIONS: SettingsSection[] = [
  {
    path: 'profile',
    label: 'Profile',
    icon: UserRoundIcon,
    group: 'Your account',
    needsOrganization: false,
  },
  {
    path: 'appearance',
    label: 'Appearance',
    icon: PaletteIcon,
    group: 'Your account',
    needsOrganization: false,
  },
  {
    path: 'security',
    label: 'Security',
    icon: ShieldCheckIcon,
    group: 'Your account',
    needsOrganization: false,
  },
  {
    path: 'organization',
    label: 'Organization & team',
    icon: Building2Icon,
    group: 'Organization',
    needsOrganization: true,
  },
  {
    path: 'connections',
    label: 'Connections',
    icon: PlugIcon,
    group: 'Organization',
    needsOrganization: true,
  },
  {
    path: 'business',
    label: 'Business',
    icon: BriefcaseBusinessIcon,
    group: 'Organization',
    needsOrganization: true,
  },
  {
    path: 'plan',
    label: 'Plan & billing',
    icon: CreditCardIcon,
    group: 'Organization',
    needsOrganization: true,
  },
  {
    path: 'autopilot',
    label: 'Autopilot',
    icon: BotIcon,
    group: 'Organization',
    needsOrganization: true,
  },
];
