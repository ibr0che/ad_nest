import {
  ActivityIcon,
  CircleCheckIcon,
  LayoutDashboardIcon,
  MegaphoneIcon,
  PlugIcon,
} from 'lucide-react';
import { useCurrentUser } from '@/auth/AuthContext';
import { AppShell, type NavItem } from '@/components/AppShell';
import { NotificationsButton } from '@/components/NotificationsButton';
import { usePrefetchWorkspace } from '@/hooks/queries';

const ITEMS: NavItem[] = [
  { to: '/app', label: 'Overview', icon: LayoutDashboardIcon, end: true },
  // Campaigns and products share one page.
  { to: '/app/campaigns', label: 'Ads & products', icon: MegaphoneIcon },
  { to: '/app/connections', label: 'Connections', icon: PlugIcon },
  { to: '/app/approvals', label: 'Approvals', icon: CircleCheckIcon },
  { to: '/app/activity', label: 'Activity', icon: ActivityIcon },
];

export function CustomerLayout() {
  const { organization } = useCurrentUser();
  // Loads the other pages' data in the background, so moving between them is instant.
  usePrefetchWorkspace();
  return (
    <AppShell
      items={ITEMS}
      title={organization?.name ?? 'Your workspace'}
      settingsTo="/app/settings"
      notifications={<NotificationsButton />}
    />
  );
}
