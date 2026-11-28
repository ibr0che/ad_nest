import { Building2Icon, ScrollTextIcon, UsersIcon } from 'lucide-react';
import { AppShell, type NavItem } from '@/components/AppShell';
import { usePrefetchAdmin } from '@/hooks/queries';

const ITEMS: NavItem[] = [
  { to: '/admin/organizations', label: 'Organizations', icon: Building2Icon },
  { to: '/admin/users', label: 'Users', icon: UsersIcon },
  { to: '/admin/audit-log', label: 'Audit log', icon: ScrollTextIcon },
];

export function AdminLayout() {
  // Loads the other pages' data in the background, so moving between them is instant.
  usePrefetchAdmin();
  return <AppShell items={ITEMS} title="Platform" badge="Admin" settingsTo="/admin/settings" />;
}
