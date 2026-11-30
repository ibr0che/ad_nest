import {
  Building2Icon,
  CreditCardIcon,
  ScrollTextIcon,
  SettingsIcon,
  StoreIcon,
  SparklesIcon,
  UsersIcon,
} from 'lucide-react';
import { AppShell, type NavItem } from '@/components/AppShell';
import { usePrefetchAdmin } from '@/hooks/queries';

const ITEMS: NavItem[] = [
  { to: '/admin/organizations', label: 'Organizations', icon: Building2Icon },
  { to: '/admin/users', label: 'Users', icon: UsersIcon },
  { to: '/admin/audit-log', label: 'Audit log', icon: ScrollTextIcon },
  { to: '/admin/shopify-stores', label: 'Shopify stores', icon: StoreIcon },
  { to: '/admin/ai-usage', label: 'AI usage', icon: SparklesIcon },
  { to: '/admin/billing', label: 'Billing', icon: CreditCardIcon },
  // Settings is a page of its own, outside the admin frame.
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
];

export function AdminLayout() {
  // Loads the other pages' data in the background, so moving between them is instant.
  usePrefetchAdmin();
  return <AppShell items={ITEMS} title="Platform" badge="Admin" />;
}
