import { Navigate, Outlet, useLocation } from 'react-router';
import type { Role } from '@adnest/shared';
import { ErrorState, FullPageLoader } from '@/components/states';
import { Button } from '@/components/ui/button';
import { WhatsNew } from '@/components/WhatsNew';
import { useMe } from '@/hooks/queries';
import { ApiError } from '@/lib/api';
import { CurrentUserContext, useAuth, useCurrentUser } from './AuthContext';
import { homePathFor, OAUTH_AUTHORIZE_PATH } from './paths';

function BlockedScreen({ title, message }: { title: string; message: string }) {
  const { signOut } = useAuth();
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="max-w-sm text-sm text-pretty text-muted-foreground">{message}</p>
      <Button variant="outline" onClick={() => void signOut()}>
        Sign out
      </Button>
    </div>
  );
}

/**
 * Requires a signed-in user whose profile the API accepts.
 * Loads GET /me once and provides it to everything below via useCurrentUser().
 */
export function RequireAuth() {
  const auth = useAuth();
  const location = useLocation();
  const me = useMe(auth.session?.user.id);

  if (auth.status === 'loading') return <FullPageLoader />;
  if (auth.status === 'signedOut') {
    // The whole address, query included: a page such as /oauth/authorize is nothing without
    // its query. PublicOnly follows it after sign-in, and only as a path inside the app.
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}${location.hash}` }}
      />
    );
  }
  if (me.isPending) return <FullPageLoader label="Loading your account" />;

  if (me.isError) {
    if (me.error instanceof ApiError && me.error.code === 'account_disabled') {
      return (
        <BlockedScreen
          title="Account disabled"
          message="Your access has been turned off. Contact your administrator if you think this is a mistake."
        />
      );
    }
    if (me.error instanceof ApiError && me.error.status === 401) {
      return (
        <BlockedScreen
          title="Session not accepted"
          message="We could not verify your session. Sign out and sign in again."
        />
      );
    }
    return (
      <div className="mx-auto flex min-h-svh max-w-md flex-col justify-center px-6">
        <ErrorState
          title="Could not load your account"
          error={me.error}
          onRetry={() => void me.refetch()}
        />
      </div>
    );
  }

  return (
    <CurrentUserContext.Provider value={me.data}>
      <Outlet />
      {/* Once for every signed-in page: what changed since this person was last here. Not over
          the consent page another tool sent the browser to, nor the setup tutorial: those pages have
          one job. */}
      {location.pathname === OAUTH_AUTHORIZE_PATH || location.pathname === '/welcome' ? null : (
        <WhatsNew />
      )}
    </CurrentUserContext.Provider>
  );
}

/** Allows only the given role; everyone else is sent to their own home. */
export function RequireRole({ role }: { role: Role }) {
  const { user } = useCurrentUser();
  if (user.role !== role) return <Navigate to={homePathFor(user.role)} replace />;
  return <Outlet />;
}

/** Sends a signed-in user to the home page for their role. */
export function RoleHomeRedirect() {
  const { user } = useCurrentUser();
  return <Navigate to={homePathFor(user.role)} replace />;
}

/** For the landing page: someone already signed in goes straight to their own home. */
export function VisitorsOnly() {
  const auth = useAuth();
  // Nothing for the moment it takes to learn whether a session exists: no flash of the
  // landing page for someone who is about to be sent into the app.
  if (auth.status === 'loading') return null;
  if (auth.status === 'signedIn') return <Navigate to="/home" replace />;
  return <Outlet />;
}

/** For login-type pages: signed-in users are sent into the app instead. */
export function PublicOnly() {
  const auth = useAuth();
  const location = useLocation();
  if (auth.status === 'loading') return <FullPageLoader />;
  if (auth.status === 'signedIn') {
    const from = (location.state as { from?: unknown } | null)?.from;
    // Only follow in-app paths, never an absolute URL.
    const target =
      typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') ? from : '/';
    return <Navigate to={target} replace />;
  }
  return <Outlet />;
}
