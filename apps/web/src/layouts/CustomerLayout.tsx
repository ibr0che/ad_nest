import {
  ActivityIcon,
  CircleCheckIcon,
  LayoutDashboardIcon,
  MegaphoneIcon,
  PlugIcon,
  WandSparklesIcon,
} from '@/components/icons';
import { AppShell, type NavItem } from '@/components/AppShell';
import { NotificationsButton } from '@/components/NotificationsButton';
import { usePrefetchWorkspace } from '@/hooks/queries';

const ITEMS: NavItem[] = [
  { to: '/app', label: 'Overview', icon: LayoutDashboardIcon, end: true },
  // Campaigns and products share one page.
  { to: '/app/campaigns', label: 'Campaigns', icon: MegaphoneIcon },
  // Ad ideas, landing pages and campaign plans.
  { to: '/app/create', label: 'Create', icon: WandSparklesIcon },
  { to: '/app/connections', label: 'Connections', icon: PlugIcon },
  { to: '/app/approvals', label: 'Approvals', icon: CircleCheckIcon },
  { to: '/app/activity', label: 'Activity', icon: ActivityIcon },
];

export function CustomerLayout() {
  // Loads the other pages' data in the background, so moving between them is instant.
  usePrefetchWorkspace();
  return <AppShell items={ITEMS} notifications={<NotificationsButton />} />;
}
