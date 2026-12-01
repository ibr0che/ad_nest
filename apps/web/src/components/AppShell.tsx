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
 * The header pane across the top of the app and of Settings: AdNest's logo and name, and the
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
    <header className="flex h-14 shrink-0 items-center gap-3 rounded-3xl border bg-card pr-2 pl-4 shadow-xs md:pl-5">
      <Link
        to="/home"
        className="flex shrink-0 items-center gap-2 text-base font-semibold tracking-tight"
      >
        <BrandLogo />
        <span>
          <BrandName />
        </span>
      </Link>
      <BetaTag />
      {badge ? (
        <span className="shrink-0 rounded border border-brand/50 bg-brand/15 px-1.5 py-0.5 text-[10px] leading-none font-medium tracking-wide text-brand uppercase">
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
}: {
  notifications?: ReactNode;
  items: NavItem[];
  badge?: string;
}) {
  return (
    <div className="flex h-dvh flex-col gap-2 overflow-hidden bg-background p-2 md:gap-3 md:p-3">
      <ShellHeader
        badge={badge}
        notifications={notifications}
        signOutInRail
        menu={<NavMenu items={items} className="md:hidden" />}
      />

      <div className="flex min-h-0 flex-1 flex-col gap-2 md:flex-row md:gap-3">
        <aside className="hidden shrink-0 items-center rounded-3xl border bg-card p-1.5 shadow-xs md:flex md:w-24 md:flex-col md:gap-0 md:px-2 md:py-6">
          <Rail items={items} />
          {/* Under the Settings gear; on phones sign out stays in the header instead. */}
          <SignOutButton
            className="hidden md:inline-flex md:size-11 md:rounded-2xl"
            iconClassName="size-5"
          />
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
