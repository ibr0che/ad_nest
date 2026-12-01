import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router';
import { useAuth } from '@/auth/AuthContext';
import { FullPageLoader } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

const WAIT_MS = 10_000;

/** Supabase puts failures in the query string or the URL fragment, depending on the flow. */
function readLinkError(): string | null {
  const sources = [window.location.search.slice(1), window.location.hash.slice(1)];
  for (const source of sources) {
    const params = new URLSearchParams(source);
    const description = params.get('error_description');
    if (description) return description;
    if (params.get('error')) return 'This sign-in link could not be used.';
  }
  return null;
}

/**
 * Supabase's note when a link worked but did not sign anyone in: with "Secure email change"
 * on, the first of the two email-change links answers "Confirmation link accepted. Please
 * proceed to confirm link sent to the other email".
 */
function readLinkMessage(): string | null {
  const sources = [window.location.search.slice(1), window.location.hash.slice(1)];
  for (const source of sources) {
    const message = new URLSearchParams(source).get('message');
    if (message) return message;
  }
  return null;
}

/**
 * Landing page for magic links and email-change links. The Supabase client reads the token
 * from the URL and establishes the session; this page waits for that and then redirects.
 */
export function AuthCallbackPage() {
  const auth = useAuth();
  // Read once on mount: the Supabase client clears the URL after processing it.
  const [linkError] = useState(readLinkError);
  const [linkMessage] = useState(readLinkMessage);
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setTimedOut(true), WAIT_MS);
    return () => window.clearTimeout(timer);
  }, []);

  if (linkMessage && !linkError) {
    const signedIn = auth.status === 'signedIn';
    return (
      <Card>
        <CardHeader>
          <CardTitle as="h1" className="text-xl">
            Link accepted
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">{linkMessage}</p>
          <Button asChild className="w-full">
            <Link to={signedIn ? '/settings/profile' : '/login'}>
              {signedIn ? 'Back to Settings' : 'Go to sign in'}
            </Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (auth.status === 'signedIn') return <Navigate to="/" replace />;

  const failed = linkError !== null || timedOut || auth.status === 'signedOut';
  if (!failed) return <FullPageLoader label="Signing you in" />;

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h1" className="text-xl">
          This link did not work
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Why it failed: the one thing this page has to say. */}
        <p className="text-sm text-muted-foreground">
          {linkError ?? 'The sign-in link is invalid or has expired. Links can only be used once.'}
        </p>
        <Button asChild className="w-full">
          <Link to="/login">Back to sign in</Link>
        </Button>
      </CardContent>
    </Card>
  );
}
