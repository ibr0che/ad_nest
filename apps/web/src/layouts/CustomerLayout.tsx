import { ActivityIcon, HomeIcon, MegaphoneIcon } from '@/components/icons';
import { AppShell, type NavItem } from '@/components/AppShell';
import { NotificationsButton } from '@/components/NotificationsButton';
import { usePrefetchWorkspace } from '@/hooks/queries';

const ITEMS: NavItem[] = [
  // Exact, or it would also be chosen on Campaigns and Activity; its views are listed instead.
  {
    to: '/app',
    label: 'Overview',
    icon: HomeIcon,
    end: true,
    also: ['/app/performance', '/app/insights'],
  },
  // The campaigns, where the AI's actions start and what anyone proposes waits for a decision.
  { to: '/app/campaigns', label: 'Campaigns', icon: MegaphoneIcon },
  // Connections is a section of Settings (/settings/connections).
  { to: '/app/activity', label: 'Activity', icon: ActivityIcon },
];

/** The views routes.tsx loads on demand (Performance, Insights), fetched once the page is in. */
const PRELOAD_PAGES = () => import('@/pages/customer/OverviewViews');

export function CustomerLayout() {
  // Loads the other pages' data and code in the background, so moving between them is instant.
  usePrefetchWorkspace(PRELOAD_PAGES);
  return <AppShell items={ITEMS} notifications={<NotificationsButton />} />;
}
