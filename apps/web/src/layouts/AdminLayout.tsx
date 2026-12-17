import { Building2Icon, CreditCardIcon, ScrollTextIcon, SparklesIcon } from '@/components/icons';
import { AppShell, type NavItem } from '@/components/AppShell';
import { usePrefetchAdmin } from '@/hooks/queries';

const ITEMS: NavItem[] = [
  // Organizations and the people in them (users were a page of their own until 2026-12-17).
  { to: '/admin/organizations', label: 'Organizations', icon: Building2Icon },
  // Its cards switch between the audit log and the Shopify stores table.
  { to: '/admin/audit-log', label: 'Audits', icon: ScrollTextIcon },
  { to: '/admin/ai-usage', label: 'AI usage', icon: SparklesIcon },
  { to: '/admin/billing', label: 'Billing', icon: CreditCardIcon },
];

export function AdminLayout() {
  // Loads the other pages' data in the background, so moving between them is instant.
  usePrefetchAdmin();
  return <AppShell items={ITEMS} badge="Admin" />;
}
