import { useLocation } from 'react-router';
import { useCurrentUser } from '@/auth/AuthContext';
import { AiChatPanel } from '@/components/AiChatList';
import { ActivityIcon, HomeIcon, MegaphoneIcon } from '@/components/icons';
import { AppShell, type NavItem } from '@/components/AppShell';
import { BrandLogo } from '@/components/BrandName';
import { NotificationsButton } from '@/components/NotificationsButton';
import { usePrefetchWorkspace } from '@/hooks/queries';
import { cn } from '@/lib/utils';

const ASSISTANT = '/app/assistant';

/** AdNest's own logo, in the brand colour like "Nest" (white on the chosen item). */
function AssistantIcon({ className }: { className?: string }) {
  return <BrandLogo className={cn('icon text-brand', className)} />;
}

const ITEMS: NavItem[] = [
  { to: '/app', label: 'Overview', icon: HomeIcon, end: true },
  // The AI chat. Owners only: see MEMBER_ITEMS.
  { to: ASSISTANT, label: 'AdNest AI', icon: AssistantIcon },
  // The campaigns, and where what the AI (or anyone) proposes waits for a decision.
  { to: '/app/campaigns', label: 'Campaigns', icon: MegaphoneIcon },
  // Connections is a section of Settings (/settings/connections).
  { to: '/app/activity', label: 'Activity', icon: ActivityIcon },
];

/** Only owners may ask the AI, so members are not shown the way to it. */
const MEMBER_ITEMS = ITEMS.filter((item) => item.to !== ASSISTANT);

export function CustomerLayout() {
  const { user } = useCurrentUser();
  const { pathname } = useLocation();
  const isOwner = user.org_role === 'owner';
  // Loads the other pages' data in the background, so moving between them is instant.
  usePrefetchWorkspace();
  return (
    <AppShell
      items={isOwner ? ITEMS : MEMBER_ITEMS}
      notifications={<NotificationsButton />}
      panel={isOwner && pathname === ASSISTANT ? <AiChatPanel /> : undefined}
    />
  );
}
