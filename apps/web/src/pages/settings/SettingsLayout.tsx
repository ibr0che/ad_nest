import type { ReactNode } from 'react';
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
  const groups = [...new Set(sections.map((section) => section.group))];
  return (
    <nav
      aria-label="Settings"
      className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] md:flex-col md:items-stretch md:gap-4 md:overflow-x-visible md:overflow-y-auto"
    >
      <Link
        to="/home"
        className="flex shrink-0 items-center gap-2 rounded-2xl px-3 py-2 text-sm font-medium text-foreground/70 transition-colors hover:bg-foreground/10 hover:text-foreground"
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
                    'flex shrink-0 items-center gap-2.5 rounded-2xl px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    isActive
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : 'text-foreground/70 hover:bg-foreground/10 hover:text-foreground',
                  )
                }
              >
                <Icon className="size-4 shrink-0" aria-hidden />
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
 * a navigation that splits Settings into sections, the section, and the footer. Like the app,
 * the frame fills the screen and only the section scrolls.
 */
export function SettingsLayout() {
  const { organization } = useCurrentUser();
  const sections = useSections();

  return (
    <div className="flex h-dvh flex-col gap-2 overflow-hidden bg-background p-2 md:gap-3 md:p-3">
      <ShellHeader notifications={organization ? <NotificationsButton /> : undefined} />
      <div className="flex min-h-0 flex-1 flex-col gap-2 md:flex-row md:gap-3">
        <aside className="shrink-0 rounded-3xl border bg-card p-1.5 shadow-xs md:w-60 md:p-3">
          <SettingsNav sections={sections} />
        </aside>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
          <main className="mx-auto w-full max-w-3xl flex-1 px-1 py-3 sm:px-6 sm:py-6">
            <Outlet />
          </main>
          <SiteFooter className="shrink-0 gap-y-1 px-2 py-3 sm:px-6" />
        </div>
      </div>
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
 * bookmarks and Stripe sessions already started. The plan card's link (#plan, or a return
 * from Stripe or an upgrade prompt) goes to Plan & billing, with its query kept; anything
 * else goes to the profile.
 */
export function OldSettingsRedirect() {
  const { search, hash } = useLocation();
  const query = new URLSearchParams(search);
  const toPlan = hash === '#plan' || query.has('billing') || query.has('upgrade');
  return <Navigate to={toPlan ? `/settings/plan${search}` : '/settings/profile'} replace />;
}
