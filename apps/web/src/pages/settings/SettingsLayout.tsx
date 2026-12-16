import { useEffect, useRef, type ReactNode } from 'react';
import { ArrowLeftIcon } from '@/components/icons';
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router';
import { useCurrentUser } from '@/auth/AuthContext';
import { ShellHeader } from '@/components/AppShell';
import { NotificationsButton } from '@/components/NotificationsButton';
import { SiteFooter } from '@/components/SiteFooter';
import { cn } from '@/lib/utils';
import { CONNECTIONS_PATH, SETTINGS_SECTIONS, type SettingsSection } from './sections';

/** The sections this person may open: organization sections only for someone in one. */
function useSections(): SettingsSection[] {
  const { organization } = useCurrentUser();
  return SETTINGS_SECTIONS.filter((section) => !section.needsOrganization || organization);
}

/** The Settings navigation: a list on the left from `md` up, a row of tabs on phones. */
function SettingsNav({ sections }: { sections: SettingsSection[] }) {
  const nav = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  // On phones the row of tabs scrolls sideways: bring the chosen one into view.
  useEffect(() => {
    const row = nav.current;
    const tab = row?.querySelector<HTMLElement>('[aria-current="page"]');
    if (row && tab) row.scrollLeft = tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2;
  }, [pathname]);
  const groups = [...new Set(sections.map((section) => section.group))];
  return (
    <nav
      ref={nav}
      aria-label="Settings"
      className="relative flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] md:flex-col md:items-stretch md:gap-4 md:overflow-x-visible md:overflow-y-auto"
    >
      <Link
        to="/home"
        className="flex h-10 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <ArrowLeftIcon className="size-4" aria-hidden />
        <span className="hidden md:inline">Back to the app</span>
        <span className="md:hidden">Back</span>
      </Link>
      {groups.map((group) => (
        <div key={group} className="flex shrink-0 items-center gap-1 md:flex-col md:items-stretch">
          <p className="hidden px-3 pb-1 text-xs font-medium text-muted-foreground md:block">
            {group}
          </p>
          {sections
            .filter((section) => section.group === group)
            .map(({ path, label, icon: Icon }) => (
              <NavLink
                key={path}
                to={`/settings/${path}`}
                className={({ isActive }) =>
                  cn(
                    'flex h-10 shrink-0 items-center gap-3 rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    // The chosen section: a quiet tint with cobalt text, as in the app's rail.
                    isActive
                      ? 'bg-accent font-semibold text-brand'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                  )
                }
              >
                <Icon className="size-5 shrink-0" aria-hidden />
                {label}
              </NavLink>
            ))}
        </div>
      ))}
    </nav>
  );
}

/**
 * Settings, on a page of its own for customers and admins alike: the same header as the app,
 * a navigation that splits Settings into sections, the section, and the footer along the
 * bottom. Like the app, the frame fills the screen and only the section scrolls.
 */
export function SettingsLayout() {
  const { organization } = useCurrentUser();
  const sections = useSections();

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <ShellHeader notifications={organization ? <NotificationsButton /> : undefined} />
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <aside className="shrink-0 border-b bg-card p-2 md:w-60 md:border-r md:border-b-0 md:px-3 md:py-4">
          <SettingsNav sections={sections} />
        </aside>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable]">
          <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-6 sm:px-8 sm:py-10">
            <Outlet />
          </main>
        </div>
      </div>
      <SiteFooter className="shrink-0 bg-card" />
    </div>
  );
}

/** An organization's section, opened by someone without one, goes to their profile instead. */
export function RequireOrganization({ children }: { children: ReactNode }) {
  const { organization } = useCurrentUser();
  return organization ? children : <Navigate to="/settings/profile" replace />;
}

/**
 * Connections used to be a page of the app (/app/connections). Bookmarks, and a round trip to
 * Google or Shopify started before the move, still arrive there: the query (the outcome, or
 * Shopify's `shop`) is kept.
 */
export function OldConnectionsRedirect() {
  const { search } = useLocation();
  return <Navigate to={`${CONNECTIONS_PATH}${search}`} replace />;
}

/**
 * The old Settings addresses (/app/settings, /admin/settings) still work: links in emails,
 * and bookmarks. They go to the profile (Plan & usage was removed: customers are not shown
 * plans).
 */
export function OldSettingsRedirect() {
  return <Navigate to="/settings/profile" replace />;
}
