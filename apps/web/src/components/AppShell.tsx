import { useState, type ComponentType, type ReactNode } from 'react';
import { Link, Outlet } from 'react-router';
import { AccountButton, SignOutButton } from '@/components/AccountButtons';
import { BetaTag, BrandLogo, BrandName } from '@/components/BrandName';
import { SidebarIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { NavMenu, Rail } from './Rail';
import { SiteFooter } from './SiteFooter';

export type NavItem = {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /** Match the path exactly (for index routes). */
  end?: boolean;
  /** Other addresses that belong to this page (an index page's own views), matched with their children. */
  also?: string[];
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
    <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-card px-4 md:px-6">
      <Link
        to="/home"
        className="flex shrink-0 items-center gap-2 font-heading text-lg font-semibold tracking-tight"
      >
        <BrandLogo />
        <span>
          <BrandName />
        </span>
      </Link>
      <BetaTag />
      {badge ? (
        <span className="shrink-0 rounded-md border bg-muted px-2 py-1 text-xs leading-none font-medium text-muted-foreground">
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

const COLLAPSED_KEY = 'adnest-nav-collapsed';

/** Whether this device keeps the navigation rail collapsed; false when storage is blocked. */
function storedCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}

/**
 * The frame shared by the customer and admin areas: the header, a navigation rail that
 * collapses to icons (remembered per device), the page, and the footer.
 *
 * The shell fills the visible screen and never scrolls itself; only the page does, so the
 * header always stays at the top. The footer runs the full width along the bottom, under the
 * rail too, and stays in view. On phones the rail is hidden and the pages are in a menu at the
 * right end of the header.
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
  const [collapsed, setCollapsed] = useState(storedCollapsed);

  function toggle() {
    setCollapsed(!collapsed);
    try {
      window.localStorage.setItem(COLLAPSED_KEY, String(!collapsed));
    } catch {
      // Storage is blocked: the choice lasts until the page is left.
    }
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <ShellHeader
        badge={badge}
        notifications={notifications}
        signOutInRail
        menu={<NavMenu items={items} className="md:hidden" />}
      />

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <aside
          className={cn(
            'hidden shrink-0 gap-1 border-r bg-card px-3 py-4 md:flex md:flex-col',
            collapsed ? 'md:w-[4.5rem]' : 'md:w-52',
          )}
        >
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className={cn('mb-2 shrink-0', collapsed ? 'self-center' : 'self-end')}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
            title={collapsed ? 'Expand navigation' : 'Collapse navigation'}
            onClick={toggle}
          >
            <SidebarIcon aria-hidden />
          </Button>
          <Rail items={items} collapsed={collapsed} />
          {/* Under Settings; on phones sign out stays in the header instead. */}
          <SignOutButton
            showLabel={!collapsed}
            className={cn('hidden md:inline-flex', collapsed && 'self-center')}
          />
        </aside>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable]">
          <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-8 sm:py-10">
            <Outlet />
          </main>
        </div>
      </div>
      <SiteFooter className="shrink-0 bg-card" />
    </div>
  );
}
