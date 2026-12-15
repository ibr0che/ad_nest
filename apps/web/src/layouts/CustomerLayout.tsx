import { ActivityIcon, HomeIcon, MegaphoneIcon } from '@/components/icons';
import { AppShell, type NavItem } from '@/components/AppShell';
import { NotificationsButton } from '@/components/NotificationsButton';
import { usePrefetchWorkspace } from '@/hooks/queries';

const ITEMS: NavItem[] = [
  { to: '/app', label: 'Overview', icon: HomeIcon, end: true },
  // The campaigns, where the AI's actions start and what anyone proposes waits for a decision.
  { to: '/app/campaigns', label: 'Campaigns', icon: MegaphoneIcon },
  // Connections is a section of Settings (/settings/connections).
  { to: '/app/activity', label: 'Activity', icon: ActivityIcon },
];

export function CustomerLayout() {
  // Loads the other pages' data in the background, so moving between them is instant.
  usePrefetchWorkspace();
  return <AppShell items={ITEMS} notifications={<NotificationsButton />} />;
}
