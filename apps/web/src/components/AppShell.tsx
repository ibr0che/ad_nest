import type { ComponentType } from 'react';
import { LogOutIcon, SettingsIcon } from 'lucide-react';
import { Link, Outlet, useMatch } from 'react-router';
import { useAuth, useCurrentUser } from '@/auth/AuthContext';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SITE_NAME } from '@/lib/site';
import { cn } from '@/lib/utils';
import { Rail } from './glass/Rail';
import { SiteFooter } from './SiteFooter';
import { ThemeToggle } from './ThemeToggle';

export type NavItem = {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /** Match the path exactly (for index routes). */
  end?: boolean;
};

/** The account button: who is signed in, their settings, and the way out. */
function AccountMenu({ settingsTo }: { settingsTo: string }) {
  const { signOut } = useAuth();
  const { user } = useCurrentUser();
  const name = user.full_name ?? user.email;
  const onSettings = useMatch(settingsTo) !== null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn('rounded-full', onSettings && 'ring-2 ring-primary')}
          aria-label="Account and settings"
        >
          <span
            aria-hidden
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground uppercase"
          >
            {name.charAt(0)}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="right" className="w-60">
        <DropdownMenuLabel className="flex flex-col gap-0.5">
          <span className="truncate font-medium">{name}</span>
          <span className="truncate text-xs font-normal text-muted-foreground">{user.email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to={settingsTo}>
            <SettingsIcon aria-hidden />
            Settings
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void signOut()}>
          <LogOutIcon aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The frame shared by the customer and admin areas, on a solid background: a navigation
 * rail, and the page with its own header and footer. On phones the rail lies along the
 * bottom.
 *
 * The shell fills the viewport and never scrolls itself; only the page does.
 */
export function AppShell({
  items,
  title,
  badge,
  settingsTo,
}: {
  items: NavItem[];
  /** Shown in the header: the workspace the person is in. */
  title: string;
  badge?: string;
  /** Where the account button's "Settings" goes. */
  settingsTo: string;
}) {
  return (
    <div className="flex h-svh flex-col-reverse gap-3 overflow-hidden bg-background p-3 md:flex-row">
      <aside className="flex shrink-0 items-center gap-2 rounded-3xl border bg-card px-2 py-2 shadow-xs md:w-24 md:flex-col md:py-4">
        <Link to="/home" className="hidden text-sm font-semibold tracking-tight md:block">
          {SITE_NAME}
        </Link>
        <Rail items={items} />
        <div className="flex shrink-0 items-center gap-1 md:flex-col">
          <ThemeToggle />
          <AccountMenu settingsTo={settingsTo} />
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-3 px-2 sm:px-6">
          <Link to="/home" className="text-sm font-semibold tracking-tight md:hidden">
            {SITE_NAME}
          </Link>
          <p className="min-w-0 truncate text-sm font-medium text-muted-foreground">{title}</p>
          {badge ? (
            <span className="rounded bg-primary px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground">
              {badge}
            </span>
          ) : null}
        </header>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <main className="mx-auto w-full max-w-5xl flex-1 px-2 py-4 sm:px-6 sm:py-6">
            <Outlet />
          </main>
          <SiteFooter className="sm:px-6" />
        </div>
      </div>
    </div>
  );
}
