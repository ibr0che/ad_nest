import { Building2Icon, ScrollTextIcon, SettingsIcon, UsersIcon } from 'lucide-react';
import { AppShell, type NavItem } from '@/components/AppShell';

const ITEMS: NavItem[] = [
  { to: '/admin/organizations', label: 'Organizations', icon: Building2Icon },
  { to: '/admin/users', label: 'Users', icon: UsersIcon },
  { to: '/admin/audit-log', label: 'Audit log', icon: ScrollTextIcon },
  { to: '/admin/settings', label: 'Settings', icon: SettingsIcon },
];

export function AdminLayout() {
  return <AppShell items={ITEMS} badge="Admin" />;
}
