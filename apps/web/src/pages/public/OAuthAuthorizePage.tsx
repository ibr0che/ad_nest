import { useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import {
  oauthAuthorizeRequestSchema,
  type OAuthAuthorizeRequest,
  type OAuthConsent,
  type ZapierScope,
} from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { BrandTile } from '@/components/BrandLogos';
import { BrandLogo, BrandName } from '@/components/BrandName';
import { FormError } from '@/components/FormField';
import { DataState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useDecideOAuth, useOAuthConsent } from '@/hooks/queries';
import { usePageTitle } from '@/hooks/usePageTitle';
import { errorMessage } from '@/lib/format';
import { leaveTo } from '@/lib/leave';

/** What each permission lets the connected tool do, in plain words. */
const SCOPE_WORDS: Record<ZapierScope, string> = {
  'events:write': 'Send business events such as leads, sales and bookings to AdNest',
  'events:read':
    'Read what happened in AdNest: campaign changes, alerts and recommendations waiting',
};

const NEVER = ['Approve, change or pause anything', 'See passwords or connection credentials'];

/** The page's frame: AdNest's name and one card, nothing that leads elsewhere. */
function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-background px-4 py-10">
      <p className="flex items-center gap-2 font-heading text-2xl font-semibold">
        <BrandLogo />
        <span>
          <BrandName />
        </span>
      </p>
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle as="h1" className="text-xl text-balance">
            {title}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">{children}</CardContent>
      </Card>
    </div>
  );
}

function Consent({
  request,
  consent,
  email,
}: {
  request: OAuthAuthorizeRequest;
  consent: OAuthConsent;
  email: string;
}) {
  const decide = useDecideOAuth();
  // Stays true after the answer arrives: the browser is on its way out.
  const [leaving, setLeaving] = useState(false);
  const busy = decide.isPending || leaving;

  function send(decision: 'allow' | 'deny') {
    decide.mutate(
      { ...request, decision },
      {
        onSuccess: ({ redirect_to }) => {
          setLeaving(true);
          leaveTo(redirect_to);
        },
      },
    );
  }

  return (
    <>
      {/* Zapier is the only tool that can ask. */}
      <BrandTile brand="zapier" />
      <section className="space-y-2">
        <h2 className="text-sm font-medium">{consent.client_name} will be able to</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          {consent.scopes.map((scope) => (
            <li key={scope}>{SCOPE_WORDS[scope]}</li>
          ))}
        </ul>
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-medium">{consent.client_name} will never be able to</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          {NEVER.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>
      <p className="text-sm text-muted-foreground">Signed in as {email}.</p>
      {consent.can_authorize ? null : (
        <p className="text-sm font-medium">
          Only an owner of {consent.organization_name} can allow this.
        </p>
      )}
      <FormError message={decide.isError ? errorMessage(decide.error) : null} />
      <div className="flex flex-wrap gap-2">
        {consent.can_authorize ? (
          <Button variant="approve" disabled={busy} onClick={() => send('allow')}>
            {busy && decide.variables?.decision === 'allow' ? 'Allowing…' : 'Allow'}
          </Button>
        ) : null}
        <Button variant="outline" disabled={busy} onClick={() => send('deny')}>
          {busy && decide.variables?.decision === 'deny' ? 'Cancelling…' : 'Cancel'}
        </Button>
      </div>
    </>
  );
}

/**
 * Where a tool connecting with OAuth (Zapier) sends the browser: "Allow Zapier to connect
 * to <organization>?". The request is read from the address and checked by the API before
 * anything is shown; the browser is only ever sent where the API's answer to a decision
 * says (the tool's registered address). A request that is malformed, or that the API
 * refuses, shows an error and goes nowhere.
 */
export function OAuthAuthorizePage() {
  usePageTitle('Allow a connection');
  const { user, organization } = useCurrentUser();
  const [params] = useSearchParams();
  const search = params.toString();
  const request = useMemo(() => {
    const parsed = oauthAuthorizeRequestSchema.safeParse(
      Object.fromEntries(new URLSearchParams(search)),
    );
    return parsed.success ? parsed.data : null;
  }, [search]);
  const hasOrganization = user.organization_id !== null;
  const consent = useOAuthConsent(hasOrganization ? request : null);

  if (!request) {
    return (
      <Frame title="This connection link is not valid">
        <p role="alert" className="text-sm text-muted-foreground">
          The address is missing something AdNest needs, so nothing was connected. Go back to the
          tool you came from and start connecting again.
        </p>
      </Frame>
    );
  }
  if (!hasOrganization) {
    return (
      <Frame title="Nothing to connect">
        <p className="text-sm text-muted-foreground">
          You are signed in as an AdNest admin ({user.email}). Admins have no organization to
          connect. Sign in as an owner of the organization instead.
        </p>
      </Frame>
    );
  }
  return (
    <Frame
      title={
        consent.data
          ? `Allow ${consent.data.client_name} to connect to ${consent.data.organization_name}?`
          : `Connect to ${organization?.name ?? 'AdNest'}`
      }
    >
      <DataState query={consent} loadingRows={4}>
        {(data) => <Consent request={request} consent={data} email={user.email} />}
      </DataState>
    </Frame>
  );
}
