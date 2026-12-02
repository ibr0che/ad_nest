import { useCurrentUser } from '@/auth/AuthContext';
import {
  ActivityIcon,
  CircleCheckIcon,
  HomeIcon,
  MegaphoneIcon,
  WandSparklesIcon,
} from '@/components/icons';
import { AppShell, type NavItem } from '@/components/AppShell';
import { BrandLogo } from '@/components/BrandName';
import { NotificationsButton } from '@/components/NotificationsButton';
import { usePrefetchWorkspace } from '@/hooks/queries';
import { cn } from '@/lib/utils';

const ASSISTANT = '/app/assistant';

/** AdNest's own logo, coloured like the other navigation icons (the `icon` class). */
function AssistantIcon({ className }: { className?: string }) {
  return <BrandLogo className={cn('icon', className)} />;
}

const ITEMS: NavItem[] = [
  { to: '/app', label: 'Overview', icon: HomeIcon, end: true },
  // The AI chat. Owners only: see MEMBER_ITEMS.
  { to: ASSISTANT, label: 'AdNest AI', icon: AssistantIcon },
  // Where what the AI (or anyone) proposes waits for a decision.
  { to: '/app/approvals', label: 'Approvals', icon: CircleCheckIcon },
  // Campaigns and products share one page.
  { to: '/app/campaigns', label: 'Campaigns', icon: MegaphoneIcon },
  // Ad ideas, landing pages and campaign plans.
  { to: '/app/create', label: 'Create', icon: WandSparklesIcon },
  // Connections is a section of Settings (/settings/connections).
  { to: '/app/activity', label: 'Activity', icon: ActivityIcon },
];

/** Only owners may ask the AI, so members are not shown the way to it. */
const MEMBER_ITEMS = ITEMS.filter((item) => item.to !== ASSISTANT);

export function CustomerLayout() {
  const { user } = useCurrentUser();
  // Loads the other pages' data in the background, so moving between them is instant.
  usePrefetchWorkspace();
  return (
    <AppShell
      items={user.org_role === 'owner' ? ITEMS : MEMBER_ITEMS}
      notifications={<NotificationsButton />}
    />
  );
}
