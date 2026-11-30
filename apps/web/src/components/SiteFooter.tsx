import { useContext } from 'react';
import { Link } from 'react-router';
import { AuthContext } from '@/auth/AuthContext';
import { SITE_LINKS, SITE_NAME } from '@/lib/site';
import { cn } from '@/lib/utils';

/** The footer on every page, signed in or not: who runs the site and where the policies are. */
export function SiteFooter({ className }: { className?: string }) {
  // Read directly, not through useAuth: a footer outside the sign-in provider counts as a visitor's.
  const signedIn = useContext(AuthContext)?.status === 'signedIn';
  const links = SITE_LINKS.filter((link) => !(signedIn && link.visitorsOnly));
  return (
    <footer
      className={cn(
        'flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t px-4 py-4 text-xs text-muted-foreground sm:px-8',
        className,
      )}
    >
      <p>
        © {new Date().getFullYear()} {SITE_NAME}. All rights reserved.
      </p>
      <nav aria-label="Site" className="flex flex-wrap gap-x-4 gap-y-1">
        {links.map(({ to, label }) => (
          <Link key={to} to={to} className="hover:text-foreground hover:underline">
            {label}
          </Link>
        ))}
      </nav>
    </footer>
  );
}
