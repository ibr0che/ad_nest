import type { ReactNode } from 'react';
import { useCurrentUser } from '@/auth/AuthContext';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useOrg } from '@/hooks/queries';
import { ApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right font-medium">{children}</dd>
    </div>
  );
}

function OrganizationCard() {
  const org = useOrg();

  let body: ReactNode;
  if (org.isPending) {
    body = <LoadingState rows={2} />;
  } else if (org.isError) {
    // A customer who has not been placed in an organization yet is an empty state, not a failure.
    body =
      org.error instanceof ApiError && org.error.status === 403 ? (
        <EmptyState
          title="No organization yet"
          description="Your account is not linked to an organization. Ask your administrator to add you."
        />
      ) : (
        <ErrorState error={org.error} onRetry={() => void org.refetch()} />
      );
  } else {
    body = (
      <dl className="divide-y">
        <Detail label="Name">{org.data.name}</Detail>
        <Detail label="Created">{formatDate(org.data.created_at)}</Detail>
      </dl>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Organization</CardTitle>
        <CardDescription>The workspace your account belongs to.</CardDescription>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}

export function OverviewPage() {
  const { user } = useCurrentUser();
  const firstName = user.full_name?.trim().split(/\s+/)[0];

  return (
    <>
      <PageHeader
        title={firstName ? `Welcome, ${firstName}` : 'Welcome'}
        description="Your account at a glance."
      />
      <div className="grid gap-4 md:grid-cols-2">
        <OrganizationCard />
        <Card>
          <CardHeader>
            <CardTitle>Your account</CardTitle>
            <CardDescription>How you are signed in.</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="divide-y">
              <Detail label="Name">{user.full_name ?? '—'}</Detail>
              <Detail label="Email">{user.email}</Detail>
              <Detail label="Member since">{formatDate(user.created_at)}</Detail>
            </dl>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
