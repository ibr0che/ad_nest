import type { ComponentType, ReactNode } from 'react';
import { Link, Outlet } from 'react-router';
import { AccountButton, SignOutButton } from '@/components/AccountButtons';
import { SITE_NAME } from '@/lib/site';
import { Rail } from './Rail';
import { SiteFooter } from './SiteFooter';

export type NavItem = {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /** Match the path exactly (for index routes). */
  end?: boolean;
};

/**
 * The header pane across the top of the app and of Settings: AdNest's name, where the person
 * is, and the bell, account and sign-out buttons. It never scrolls away.
 */
export function ShellHeader({
  title,
  badge,
  notifications,
}: {
  /** Where the person is: their workspace, or "Settings". */
  title: string;
  badge?: string;
  /** The bell, where the area has something to notify about. Sits before the account button. */
  notifications?: ReactNode;
}) {
  return (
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
        <AccountButton />
        <SignOutButton />
      </div>
    </header>
  );
}

/**
 * The frame shared by the customer and admin areas: the header, a navigation rail, the page,
 * and the footer.
 *
 * The shell fills the visible screen and never scrolls itself; only the page does, so the
 * header always stays at the top. The footer comes at the end of the page: the page is at
 * least as tall as the space it has, so on a short page the footer still sits at the bottom,
 * and on a long one it is reached by scrolling down. On phones the rail lies along the
 * bottom.
 */
export function AppShell({
  items,
  title,
  badge,
  notifications,
}: {
  notifications?: ReactNode;
  items: NavItem[];
  /** Shown in the header: the workspace the person is in. */
  title: string;
  badge?: string;
}) {
  return (
    <div className="flex h-dvh flex-col gap-2 overflow-hidden bg-background p-2 md:gap-3 md:p-3">
      <ShellHeader title={title} badge={badge} notifications={notifications} />

      <div className="flex min-h-0 flex-1 flex-col-reverse gap-2 md:flex-row md:gap-3">
        <aside className="flex shrink-0 items-center rounded-3xl border bg-card p-1.5 shadow-xs md:w-24 md:flex-col md:px-2 md:py-6">
          <Rail items={items} />
        </aside>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
          <main className="mx-auto w-full max-w-5xl flex-1 px-1 py-3 sm:px-6 sm:py-6">
            <Outlet />
          </main>
          {/* After the page; the page (flex-1) fills any space left, so this is always last. */}
          <SiteFooter className="shrink-0 gap-y-1 px-2 py-3 sm:px-6" />
        </div>
      </div>
    </div>
  );
}
