import { MenuIcon, SettingsIcon } from '@/components/icons';
import { Link, NavLink, useLocation } from 'react-router';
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
/** Whether `pathname` is at or under `to`. */
const under = (pathname: string, to: string) => pathname === to || pathname.startsWith(`${to}/`);

/** Whether a page is the one shown: the rail and the phone menu use the same rule. */
export function isCurrent(
  pathname: string,
  { to, end, also }: Pick<NavItem, 'to' | 'end' | 'also'>,
) {
  return (
    (end ? pathname === to : under(pathname, to)) ||
    (also ?? []).some((path) => under(pathname, path))
  );
}

export function NavMenu({ items, className }: { items: NavItem[]; className?: string }) {
  const { pathname } = useLocation();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Menu" className={className}>
          <MenuIcon className="size-5" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        {items.map((item) => {
          const { to, label, icon: Icon } = item;
          const current = isCurrent(pathname, item);
          return (
            <DropdownMenuItem
              key={to}
              asChild
              className={cn('py-2', current && 'bg-accent font-medium text-brand')}
            >
              <Link to={to} aria-current={current ? 'page' : undefined}>
                <Icon aria-hidden />
                {label}
              </Link>
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          asChild
          className={cn(
            'py-2',
            under(pathname, SETTINGS_PATH) && 'bg-accent font-medium text-brand',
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
  const { pathname } = useLocation();
  return (
    <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
      {items.map((item) => {
        const { to, label, icon: Icon } = item;
        const isActive = isCurrent(pathname, item);
        return (
          <Link
            key={to}
            to={to}
            aria-current={isActive ? 'page' : undefined}
            title={collapsed ? label : undefined}
            aria-label={collapsed ? label : undefined}
            className={cn(ITEM, ITEM_STATE({ isActive }))}
          >
            <Icon className="size-5 shrink-0" aria-hidden />
            {collapsed ? null : <span className="truncate">{label}</span>}
          </Link>
        );
      })}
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
