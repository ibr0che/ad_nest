import { MenuIcon, SettingsIcon } from '@/components/icons';
import { NavLink, useLocation } from 'react-router';
import type { NavItem } from '@/components/AppShell';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

/**
 * The navigation on phones: a menu button in the header that drops down the pages, with
 * Settings last (the owner's choice, 2026-11-30, replacing the bottom tab bar). From `md` up
 * the rail is used instead.
 */
export function NavMenu({ items, className }: { items: NavItem[]; className?: string }) {
  const { pathname } = useLocation();
  const isCurrent = (to: string, end?: boolean) =>
    end ? pathname === to : pathname === to || pathname.startsWith(`${to}/`);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Menu" className={className}>
          <MenuIcon className="size-5" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        {items.map(({ to, label, icon: Icon, end }) => {
          const current = isCurrent(to, end);
          return (
            <DropdownMenuItem
              key={to}
              asChild
              className={cn('py-2', current && 'bg-accent font-medium text-accent-foreground')}
            >
              <NavLink to={to} end={end}>
                <Icon aria-hidden />
                {label}
              </NavLink>
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          asChild
          className={cn(
            'py-2',
            isCurrent(SETTINGS_PATH) && 'bg-accent font-medium text-accent-foreground',
          )}
        >
          <NavLink to={SETTINGS_PATH}>
            <SettingsIcon aria-hidden />
            Settings
          </NavLink>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Where the Settings button goes: Settings' own page, outside the app frame. */
export const SETTINGS_PATH = '/settings';

const ITEM =
  'flex h-10 shrink-0 items-center gap-3 rounded-lg px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset';

// The chosen page: a quiet tint with cobalt text, not a solid fill.
const ITEM_STATE = ({ isActive }: { isActive: boolean }) =>
  isActive
    ? 'bg-accent text-brand font-semibold'
    : 'text-muted-foreground hover:bg-muted hover:text-foreground';

/**
 * The main navigation from `md` up: a column on the left, each page an icon with its
 * name beside it, and Settings apart at the bottom. Collapsed, only the icons show (the
 * names stay as each link's tooltip and accessible name). On phones the rail is hidden and
 * `NavMenu` in the header takes its place.
 */
export function Rail({ items, collapsed = false }: { items: NavItem[]; collapsed?: boolean }) {
  return (
    <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
      {items.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          title={collapsed ? label : undefined}
          aria-label={collapsed ? label : undefined}
          className={(state) => cn(ITEM, ITEM_STATE(state))}
        >
          <Icon className="size-5 shrink-0" aria-hidden />
          {collapsed ? null : <span className="truncate">{label}</span>}
        </NavLink>
      ))}
      <NavLink
        to={SETTINGS_PATH}
        title="Settings"
        aria-label={collapsed ? 'Settings' : undefined}
        className={(state) => cn(ITEM, 'mt-auto', ITEM_STATE(state))}
      >
        <SettingsIcon className="size-5 shrink-0" aria-hidden />
        {collapsed ? null : <span className="truncate">Settings</span>}
      </NavLink>
    </nav>
  );
}
