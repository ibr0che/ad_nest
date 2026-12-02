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

const ITEM_STATE = ({ isActive }: { isActive: boolean }) =>
  isActive
    ? 'bg-primary text-primary-foreground shadow-sm'
    : 'text-foreground/70 hover:bg-foreground/10 hover:text-foreground';

/**
 * The main navigation from `md` up: a slim vertical rail on the left, with room between the
 * items, and Settings apart at the bottom as an icon only. On phones the rail is hidden and
 * `NavMenu` in the header takes its place.
 */
export function Rail({ items }: { items: NavItem[] }) {
  return (
    <nav
      aria-label="Main"
      className="flex min-w-0 flex-1 items-stretch gap-0.5 overflow-x-auto md:flex-col md:items-center md:gap-4 md:self-stretch md:overflow-x-visible md:overflow-y-auto"
    >
      {items.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={(state) =>
            cn(
              'flex min-w-min flex-1 flex-col items-center justify-center gap-1 rounded-2xl px-0 py-2 text-[9px] leading-none font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring md:w-[4.75rem] md:min-w-0 md:flex-none md:shrink-0 md:px-0.5 md:py-2 md:text-[10px]',
              ITEM_STATE(state),
            )
          }
        >
          <Icon className="size-5 shrink-0 md:size-[18px]" aria-hidden />
          {/* On phones a long label wraps onto a second line rather than being cut off. The
              line is a little taller than the letters: `truncate` hides what overflows, and
              with no spare height it cut the tails off g and p ("Campaigns"). */}
          <span className="max-w-full text-center leading-tight md:truncate md:leading-normal">
            {label}
          </span>
        </NavLink>
      ))}
      <NavLink
        to={SETTINGS_PATH}
        aria-label="Settings"
        title="Settings"
        className={(state) =>
          cn(
            'flex shrink-0 items-center justify-center rounded-2xl px-2 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring md:mt-auto md:size-11 md:px-0',
            ITEM_STATE(state),
          )
        }
      >
        <SettingsIcon className="size-5 shrink-0" aria-hidden />
      </NavLink>
    </nav>
  );
}
