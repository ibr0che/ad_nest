import type { ComponentType, ReactNode } from 'react';
import { Link, Outlet } from 'react-router';
import { AccountButton, SignOutButton } from '@/components/AccountButtons';
import { BetaTag, BrandLogo, BrandName } from '@/components/BrandName';
import { NavMenu, Rail } from './Rail';
import { SiteFooter } from './SiteFooter';

export type NavItem = {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /** Match the path exactly (for index routes). */
  end?: boolean;
};

/**
 * The header bar across the top of the app and of Settings: AdNest's logo and name, and the
 * bell, account and sign-out buttons. It never scrolls away.
 */
export function ShellHeader({
  badge,
  notifications,
  signOutInRail = false,
  menu,
}: {
  /** A small label after the name, such as "Admin". */
  badge?: string;
  /**
   * The app's frame shows sign out under the Settings gear from `md` up; the header then
   * keeps it for phones only, where the bottom bar has no room for it.
   */
  signOutInRail?: boolean;
  /** The bell, where the area has something to notify about. Sits before the account button. */
  notifications?: ReactNode;
  /** The phones' page menu, at the right end. */
  menu?: ReactNode;
}) {
  return (
    <header className="flex h-16 shrink-0 items-center gap-3 border-b bg-card px-4 md:px-6">
      <Link to="/home" className="flex shrink-0 items-center gap-2 font-heading text-xl font-bold">
        <BrandLogo />
        <span>
          <BrandName />
        </span>
      </Link>
      <BetaTag />
      {badge ? (
        <span className="shrink-0 rounded-md bg-primary px-2 py-1 text-xs leading-none font-semibold text-primary-foreground">
          {badge}
        </span>
      ) : null}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {notifications}
        <AccountButton />
        <SignOutButton className={signOutInRail ? 'md:hidden' : undefined} />
        {menu}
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
 * and on a long one it is reached by scrolling down. On phones the rail is hidden and the
 * pages are in a menu at the right end of the header.
 */
export function AppShell({
  items,
  badge,
  notifications,
  panel,
}: {
  notifications?: ReactNode;
  items: NavItem[];
  badge?: string;
  /** A page's own column against the rail, as tall as it; the page brings its own for phones. */
  panel?: ReactNode;
}) {
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <ShellHeader
        badge={badge}
        notifications={notifications}
        signOutInRail
        menu={<NavMenu items={items} className="md:hidden" />}
      />

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <aside className="hidden shrink-0 gap-1 border-r bg-card px-3 py-5 md:flex md:w-52 md:flex-col">
          <Rail items={items} />
          {/* Under Settings; on phones sign out stays in the header instead. */}
          <SignOutButton showLabel className="hidden md:inline-flex" />
        </aside>
        {panel}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable]">
          <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-8 sm:py-8">
            <Outlet />
          </main>
          {/* After the page; the page (flex-1) fills any space left, so this is always last. */}
          <SiteFooter className="shrink-0" />
        </div>
      </div>
    </div>
  );
}
