import { Link, useSearchParams } from 'react-router';
import { ContentPage, type ContentSection } from '@/components/ContentPage';
import { LoadingState } from '@/components/states';
import { useMetaDataDeletionStatus } from '@/hooks/queries';
import { ApiError } from '@/lib/api';
import { SITE_NAME } from '@/lib/site';
import { SupportContact } from './ContactPage';

const SECTIONS: ContentSection[] = [
  {
    heading: 'Disconnect a service',
    body: (
      <p>
        An owner can disconnect Google Ads, Shopify, TikTok, Meta, Stripe or Zapier at any time
        under Settings, Connections. What we hold from that service is deleted at once, as the{' '}
        <Link to="/privacy#delete-your-data">Privacy Policy</Link> describes.
      </p>
    ),
  },
  {
    heading: 'Remove AdNest from Facebook',
    body: (
      <>
        <p>
          In Facebook, open Settings and privacy, Settings, then Business integrations (or Apps and
          websites). Remove {SITE_NAME} and send the request to delete your data.
        </p>
        <p>
          Facebook tells us about the request. We delete every Meta connection you made in{' '}
          {SITE_NAME}, with its access token, the list of ad accounts and the permissions you
          granted, straight away, and keep nothing about you from Meta. Facebook shows you a
          confirmation code; enter the address Facebook gives you, or come back here with the code,
          to see the request’s status.
        </p>
      </>
    ),
  },
  {
    heading: 'Ask us',
    body: (
      <p>
        To have anything else deleted, or your whole account, write to <SupportContact /> from the
        email address you sign in with and say what you want deleted. We confirm by email and
        complete the deletion within 30 days, keeping only the records the law requires us to keep.
      </p>
    ),
  },
];

const dateTime = (value: string) =>
  new Date(value).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' });

/** The status of one request from Facebook, when the page is opened with ?code=. */
function RequestStatus({ code }: { code: string }) {
  const query = useMetaDataDeletionStatus(code);
  let body;
  if (query.isPending) {
    body = <LoadingState rows={2} />;
  } else if (query.data) {
    body = (
      <p>
        Your request was received on {dateTime(query.data.requested_at)} and is{' '}
        <strong>complete</strong>
        {query.data.completed_at ? ` (${dateTime(query.data.completed_at)})` : ''}. Every Meta
        connection made with your Facebook sign-in has been deleted from {SITE_NAME}, with its
        access token, ad account list and permissions.
      </p>
    );
  } else if (query.error instanceof ApiError && query.error.status === 404) {
    body = (
      <p>
        We have no request with this confirmation code. Check the code Facebook gave you, or write
        to <SupportContact />.
      </p>
    );
  } else {
    body = (
      <p>
        The status could not be loaded right now. Try again in a minute, or write to{' '}
        <SupportContact />.
      </p>
    );
  }
  return (
    <div className="space-y-3 rounded-xl border bg-card p-5" aria-live="polite">
      <p className="text-muted-foreground">
        Confirmation code <span className="font-mono">{code}</span>
      </p>
      {body}
    </div>
  );
}

/**
 * How to have data deleted, and the status page Meta's data deletion callback points to
 * (/data-deletion?code=<confirmation code>). Public.
 */
export function DataDeletionPage() {
  const [params] = useSearchParams();
  const code = params.get('code')?.trim() || null;
  return (
    <ContentPage
      title="Data deletion"
      intro={<p>You can have the data {SITE_NAME} holds about you deleted in any of these ways.</p>}
      sections={
        code
          ? [{ heading: 'Your request', body: <RequestStatus code={code} /> }, ...SECTIONS]
          : SECTIONS
      }
    />
  );
}
