import type { ComponentType, ReactNode } from 'react';
import { LogOutIcon } from 'lucide-react';
import { Link, Outlet, useMatch } from 'react-router';
import { useAuth, useCurrentUser } from '@/auth/AuthContext';
import { Button } from '@/components/ui/button';
import { SITE_NAME } from '@/lib/site';
import { cn } from '@/lib/utils';
import { Rail } from './glass/Rail';
import { SiteFooter } from './SiteFooter';

export type NavItem = {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /** Match the path exactly (for index routes). */
  end?: boolean;
};

/** The account button: the signed-in person's initial, which opens their settings. */
function AccountButton({ settingsTo }: { settingsTo: string }) {
  const { user } = useCurrentUser();
  const name = user.full_name ?? user.email;
  const onSettings = useMatch(settingsTo) !== null;

  return (
    <Button
      asChild
      variant="ghost"
      size="icon"
      className={cn('rounded-full', onSettings && 'ring-2 ring-primary')}
    >
      <Link to={settingsTo} aria-label="Account and settings" title={name}>
        <span
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground uppercase"
        >
          {name.charAt(0)}
        </span>
      </Link>
    </Button>
  );
}

function SignOutButton() {
  const { signOut } = useAuth();
  return (
    <Button
      variant="ghost"
      size="icon"
      className="rounded-full text-muted-foreground hover:text-foreground"
      aria-label="Sign out"
      title="Sign out"
      onClick={() => void signOut()}
    >
      <LogOutIcon aria-hidden />
    </Button>
  );
}

/**
 * The frame shared by the customer and admin areas: a header across the top (the name, the
 * workspace, and the bell, account and sign-out buttons), a navigation rail, the page, and
 * the footer.
 *
 * The shell fills the viewport and never scrolls itself; only the page does. So the header
 * always stays at the top and the footer at the bottom of the page area. On phones the rail
 * lies along the bottom, below the footer, and the footer is kept to a compact strip.
 */
export function AppShell({
  items,
  title,
  badge,
  settingsTo,
  notifications,
}: {
  /** The bell, where the area has something to notify about. Sits before the account button. */
  notifications?: ReactNode;
  items: NavItem[];
  /** Shown in the header: the workspace the person is in. */
  title: string;
  badge?: string;
  /** Where the account button goes: the settings page, which also has the theme and sign out. */
  settingsTo: string;
}) {
  return (
    <div className="flex h-svh flex-col gap-2 overflow-hidden bg-background p-2 md:gap-3 md:p-3">
      <header className="flex h-14 shrink-0 items-center gap-3 rounded-3xl border bg-card pr-2 pl-4 shadow-xs md:pl-5">
        <Link to="/home" className="shrink-0 text-base font-semibold tracking-tight">
          {SITE_NAME}
        </Link>
        <span aria-hidden className="h-5 w-px shrink-0 bg-border" />
        <p className="min-w-0 truncate text-sm font-medium text-muted-foreground">{title}</p>
        {badge ? (
          <span className="shrink-0 rounded bg-primary px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground">
            {badge}
          </span>
        ) : null}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {notifications}
          <AccountButton settingsTo={settingsTo} />
          <SignOutButton />
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col-reverse gap-2 md:flex-row md:gap-3">
        <aside className="flex shrink-0 items-center rounded-3xl border bg-card p-1.5 shadow-xs md:w-24 md:flex-col md:px-2 md:py-6">
          <Rail items={items} />
        </aside>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
          <main className="mx-auto w-full max-w-5xl flex-1 px-1 py-3 sm:px-6 sm:py-6">
            <Outlet />
          </main>
          {/* At the end of short pages anyway, and it stays in view on long ones. */}
          <SiteFooter className="sticky bottom-0 gap-y-1 bg-background px-2 py-2 backdrop-blur-xl sm:px-6 md:py-3" />
        </div>
      </div>
    </div>
  );
}
