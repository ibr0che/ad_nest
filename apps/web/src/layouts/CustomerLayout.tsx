import {
  ActivityIcon,
  CircleCheckIcon,
  LayoutDashboardIcon,
  MegaphoneIcon,
  PlugIcon,
  ShoppingBagIcon,
  SettingsIcon,
  WalletIcon,
} from 'lucide-react';
import { AppShell, type NavItem } from '@/components/AppShell';

const ITEMS: NavItem[] = [
  { to: '/app', label: 'Overview', icon: LayoutDashboardIcon, end: true },
  { to: '/app/campaigns', label: 'Campaigns', icon: MegaphoneIcon },
  { to: '/app/budget', label: 'Budget', icon: WalletIcon },
  { to: '/app/products', label: 'Products', icon: ShoppingBagIcon },
  { to: '/app/connections', label: 'Connections', icon: PlugIcon },
  { to: '/app/approvals', label: 'Approvals', icon: CircleCheckIcon },
  { to: '/app/activity', label: 'Activity', icon: ActivityIcon },
  { to: '/app/settings', label: 'Settings', icon: SettingsIcon },
];

export function CustomerLayout() {
  return <AppShell items={ITEMS} />;
}
