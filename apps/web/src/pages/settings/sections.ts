/** Where Google Ads and Shopify are connected: a Settings section. */
export const CONNECTIONS_PATH = '/settings/connections';

export type SettingsSection = {
  /** The page's address under /settings. */
  path: string;
  label: string;
  /** What someone goes there to do, in a few words. */
  cue: string;
  /** The cue for an owner, where owners can do more there than others. */
  ownerCue?: string;
  group: 'Business and advertising' | 'Your account';
  /** Shown only to someone in an organization (customers; never admins). */
  needsOrganization: boolean;
  /** Other words someone might search for to find it. */
  keywords: string[];
};

/** Every Settings page, in the order the Settings directory lists them. */
export const SETTINGS_SECTIONS: SettingsSection[] = [
  {
    path: 'connections',
    label: 'Connections',
    cue: 'See what is connected',
    ownerCue: 'Connect Google Ads or your store',
    group: 'Business and advertising',
    needsOrganization: true,
    keywords: [
      'google ads',
      'reconnect',
      'disconnect',
      'shopify',
      'store',
      'stripe',
      'meta',
      'tiktok',
      'zapier',
      'sync',
      'integrations',
    ],
  },
  {
    path: 'business',
    label: 'Business',
    cue: 'Your business, goal and ad budget',
    ownerCue: 'Describe your business, goal and ad budget',
    group: 'Business and advertising',
    needsOrganization: true,
    keywords: ['website', 'products', 'goal', 'customers', 'industry', 'location', 'profile'],
  },
  {
    path: 'autopilot',
    label: 'AdNest Control',
    cue: 'What AdNest may do on its own',
    ownerCue: 'Set spending limits and approval rules',
    group: 'Business and advertising',
    needsOrganization: true,
    keywords: ['autopilot', 'approval', 'automatic', 'limits', 'emails', 'removal'],
  },
  {
    path: 'organization',
    label: 'Organization & team',
    cue: 'Your organization and teammates',
    ownerCue: 'Invite and manage teammates',
    group: 'Business and advertising',
    needsOrganization: true,
    keywords: ['invite', 'team', 'members', 'teammates', 'owner', 'company name'],
  },
  {
    path: 'profile',
    label: 'Profile',
    cue: 'Your name, picture and email',
    group: 'Your account',
    needsOrganization: false,
    keywords: ['name', 'email', 'picture', 'photo', 'avatar'],
  },
  {
    path: 'security',
    label: 'Security',
    cue: 'Change your password or sign out',
    group: 'Your account',
    needsOrganization: false,
    keywords: ['password', 'sign out', 'log out'],
  },
  {
    path: 'appearance',
    label: 'Appearance',
    cue: 'Light, dark or match your device',
    group: 'Your account',
    needsOrganization: false,
    keywords: ['dark', 'light', 'theme', 'mode'],
  },
];

export type SettingsTask = {
  label: string;
  /** The section it is in. */
  section: string;
  /** The control's anchor in that section, so the search can go straight to it. */
  anchor: string;
  keywords: string[];
  /** Only an owner can do it; others are not offered it. */
  ownerOnly?: boolean;
};

/** Single controls the search can go straight to, beyond the sections themselves. */
export const SETTINGS_TASKS: SettingsTask[] = [
  {
    label: 'Monthly ad budget (your business)',
    section: 'business',
    anchor: 'monthly-ad-budget',
    keywords: ['budget', 'monthly', 'spend'],
  },
  {
    label: 'Spending limits for AdNest',
    section: 'autopilot',
    anchor: 'spending-limits',
    keywords: ['budget', 'limit', 'ceiling', 'maximum daily spend', 'spend'],
  },
  {
    label: 'Approval emails',
    section: 'autopilot',
    anchor: 'approval-emails',
    keywords: ['email', 'notifications', 'approval'],
  },
  {
    label: 'Invite a teammate',
    section: 'organization',
    anchor: 'invite',
    keywords: ['invite', 'add member', 'teammate'],
    ownerOnly: true,
  },
  {
    label: 'Change your password',
    section: 'security',
    anchor: 'password',
    keywords: ['password', 'reset'],
  },
];

export type SettingsResult = { label: string; cue: string; to: string };

/** A section's cue for this person. */
export const cueFor = (section: SettingsSection, isOwner: boolean) =>
  (isOwner && section.ownerCue) || section.cue;

/**
 * What a search finds among the sections and controls this person may open: controls first
 * (they go straight to the setting), then sections. Case and extra spaces are ignored.
 */
export function searchSettings(
  query: string,
  sections: SettingsSection[],
  isOwner: boolean,
): SettingsResult[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!q) return [];
  const hit = (words: string[]) =>
    words.some((word) => word.toLowerCase().includes(q) || q.includes(word.toLowerCase()));
  const open = new Map(sections.map((section) => [section.path, section]));
  const tasks = SETTINGS_TASKS.filter(
    (task) =>
      open.has(task.section) && (isOwner || !task.ownerOnly) && hit([task.label, ...task.keywords]),
  ).map((task) => ({
    label: task.label,
    cue: `In ${open.get(task.section)!.label}`,
    to: `/settings/${task.section}#${task.anchor}`,
  }));
  const found = sections
    .filter((section) => hit([section.label, cueFor(section, isOwner), ...section.keywords]))
    .map((section) => ({
      label: section.label,
      cue: cueFor(section, isOwner),
      to: `/settings/${section.path}`,
    }));
  return [...tasks, ...found];
}
