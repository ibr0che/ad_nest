import { Link, NavLink, Outlet } from 'react-router';
import { useAuth } from '@/auth/AuthContext';
import { BetaTag, BrandLogo, BrandName } from '@/components/BrandName';
import { SiteFooter } from '@/components/SiteFooter';
import { ThemeToggle } from '@/components/ThemeToggle';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const HEADER_LINKS = [
  { to: '/about', label: 'About' },
  { to: '/contact', label: 'Contact' },
];

/**
 * The frame for every page outside the app: sign-in pages, the policies, About, Contact and
 * "page not found". A header with the way in, the page, and the footer with the policies.
 * The frame is at least as tall as the visible screen and the page fills what is left, so
 * the footer is at the bottom even on a short page.
 */
export function PublicLayout() {
  const { status } = useAuth();

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="flex items-center gap-2 border-b bg-card px-4 py-3 sm:h-14 sm:gap-6 sm:px-8">
        <div className="flex shrink-0 items-center gap-2">
          <Link
            to="/"
            className="flex items-center gap-2 font-heading text-lg font-semibold tracking-tight"
          >
            <BrandLogo />
            <span>
              <BrandName />
            </span>
          </Link>
          {/* No room for it on phones, beside the way in. */}
          <span className="hidden sm:inline-flex">
            <BetaTag />
          </span>
        </div>
        {/* On phones About and Contact live in the footer only, so the header stays one row. */}
        <nav aria-label="Main" className="hidden gap-4 text-sm sm:flex">
          {HEADER_LINKS.map(({ to, label }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cn(
                  'hover:text-foreground',
                  isActive ? 'font-medium text-foreground' : 'text-muted-foreground',
                )
              }
            >
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
          <ThemeToggle />
          {status === 'signedIn' ? (
            <Button asChild size="sm">
              <Link to="/home">Open the app</Link>
            </Button>
          ) : (
            <>
              <Button asChild size="sm" variant="ghost" className="px-2 sm:px-2.5">
                <Link to="/login">Sign in</Link>
              </Button>
              <Button asChild size="sm" className="px-2 sm:px-2.5">
                <Link to="/signup">Get started</Link>
              </Button>
            </>
          )}
        </div>
      </header>
      <main className="flex flex-1 flex-col">
        <Outlet />
      </main>
      <SiteFooter className="bg-card" />
    </div>
  );
}

/** Centers a narrow card in the page: sign in, sign up and the password pages. */
export function CenteredCard() {
  return (
    <div className="flex flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <Outlet />
      </div>
    </div>
  );
}
