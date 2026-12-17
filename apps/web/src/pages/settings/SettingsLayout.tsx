import { useEffect, type ReactNode } from 'react';
import { ArrowLeftIcon, ChevronRightIcon } from '@/components/icons';
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router';
import { useCurrentUser } from '@/auth/AuthContext';
import { homePathFor } from '@/auth/paths';
import { ShellHeader } from '@/components/AppShell';
import { NotificationsButton } from '@/components/NotificationsButton';
import { SiteFooter } from '@/components/SiteFooter';
import { cn } from '@/lib/utils';
import { CONNECTIONS_PATH, SETTINGS_SECTIONS, type SettingsSection } from './sections';

/** The sections this person may open: organization sections only for someone in one. */
export function useSections(): SettingsSection[] {
  const { organization } = useCurrentUser();
  return SETTINGS_SECTIONS.filter((section) => !section.needsOrganization || organization);
}

/** The sections' groups, in order, each with its sections. */
export function groupSections(sections: SettingsSection[]) {
  const groups = [...new Set(sections.map((section) => section.group))];
  return groups.map((group) => ({
    group,
    sections: sections.filter((section) => section.group === group),
  }));
}

/** One row of the Settings directory: name, what it is for, and a chevron. */
export function DirectoryRow({ to, label, cue }: { to: string; label: string; cue: string }) {
  return (
    <li>
      <Link
        to={to}
        className="press flex min-h-12 items-baseline gap-3 px-4 py-2.5 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset sm:items-center"
      >
        <span className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-4">
          <span className="block text-sm font-medium sm:w-44 sm:shrink-0">{label}</span>
          <span className="block text-sm text-muted-foreground">{cue}</span>
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </Link>
    </li>
  );
}

/** From `md` up, beside a section: every section, so the next one is one click away. */
function SettingsSideNav({ sections }: { sections: SettingsSection[] }) {
  return (
    <nav aria-label="Settings" className="flex flex-col gap-5">
      {groupSections(sections).map(({ group, sections: inGroup }) => (
        <div key={group} className="flex flex-col">
          <p className="px-3 pb-1.5 text-xs font-medium text-muted-foreground">{group}</p>
          {inGroup.map(({ path, label }) => (
            <NavLink
              key={path}
              to={`/settings/${path}`}
              className={({ isActive }) =>
                cn(
                  'press flex h-9 items-center rounded-lg border-l-2 px-3 text-sm font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  // The chosen section: a quiet tint with cobalt text, as in the app's rail.
                  isActive
                    ? 'border-brand font-semibold text-brand'
                    : 'border-transparent text-muted-foreground hover:bg-muted hover:text-foreground',
                )
              }
            >
              {label}
            </NavLink>
          ))}
        </div>
      ))}
    </nav>
  );
}

/**
 * Opens the control a search result points to (`#anchor`) once its section has loaded:
 * scrolls it into view and puts the keyboard there.
 */
function useScrollToAnchor() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (!hash) return;
    let tries = 0;
    // The sections load their code and data first; look for up to five seconds.
    const timer = setInterval(() => {
      const target = document.getElementById(decodeURIComponent(hash.slice(1)));
      if (!target) {
        if (++tries > 50) clearInterval(timer);
        return;
      }
      clearInterval(timer);
      target.scrollIntoView?.({ block: 'center' });
      const control = target.matches('input, select, textarea, button')
        ? target
        : target.querySelector<HTMLElement>('input, select, textarea, button');
      control?.focus({ preventScroll: true });
    }, 100);
    return () => clearInterval(timer);
  }, [pathname, hash]);
}

/**
 * Settings, on a page of its own for customers and admins alike: the same header as the app,
 * then either the Settings directory (/settings) or one section. Inside a section, "All
 * settings" and the way back to the app are always at the top; from `md` up the sections are
 * also listed on the left. Like the app, the frame fills the screen and only the page scrolls.
 */
export function SettingsLayout() {
  const { user, organization } = useCurrentUser();
  const sections = useSections();
  const { pathname } = useLocation();
  const atHome = pathname.replace(/\/$/, '') === '/settings';
  useScrollToAnchor();

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <ShellHeader notifications={organization ? <NotificationsButton /> : undefined} />
      <div className="flex min-h-0 flex-1">
        {atHome ? null : (
          <aside className="hidden w-56 shrink-0 overflow-y-auto border-r px-3 py-6 md:block">
            <SettingsSideNav sections={sections} />
          </aside>
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable]">
          <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6 sm:px-8 sm:py-8">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-2 text-sm">
              {atHome ? (
                <span />
              ) : (
                <Link
                  to="/settings"
                  className="-ml-2 inline-flex h-10 items-center gap-1.5 rounded-lg px-2 font-medium text-brand outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <ArrowLeftIcon className="size-4" aria-hidden />
                  All settings
                </Link>
              )}
              <Link
                to={homePathFor(user.role)}
                className="-mr-2 inline-flex h-10 items-center rounded-lg px-2 font-medium text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {user.role === 'admin' ? 'Back to admin' : 'Back to Overview'}
              </Link>
            </div>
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
