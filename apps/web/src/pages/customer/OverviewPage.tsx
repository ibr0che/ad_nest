import type { ReactNode } from 'react';
import { Building2, UserRound } from 'lucide-react';
import { useCurrentUser } from '@/auth/AuthContext';
import { Detail } from '@/components/Detail';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { VividCard, VividIcon } from '@/components/VividCard';
import { useOrg } from '@/hooks/queries';
import { ApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';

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
    <VividCard gradientClassName="bg-gradient-to-r from-primary via-chart-3 to-chart-2">
      <CardHeader>
        <div className="flex items-center gap-3">
          <VividIcon
            icon={<Building2 className="size-5" />}
            className="bg-primary/15 text-primary group-hover:bg-primary/25"
          />
          <div>
            <CardTitle>Organization</CardTitle>
            <CardDescription>The workspace your account belongs to.</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </VividCard>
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
        <VividCard gradientClassName="bg-gradient-to-r from-chart-2 via-chart-3 to-primary">
          <CardHeader>
            <div className="flex items-center gap-3">
              <VividIcon
                icon={<UserRound className="size-5" />}
                className="bg-chart-2/20 text-chart-2 group-hover:bg-chart-2/30"
              />
              <div>
                <CardTitle>Your account</CardTitle>
                <CardDescription>How you are signed in.</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <dl className="divide-y">
              <Detail label="Name">{user.full_name ?? '—'}</Detail>
              <Detail label="Email">{user.email}</Detail>
              <Detail label="Member since">{formatDate(user.created_at)}</Detail>
            </dl>
          </CardContent>
        </VividCard>
      </div>
    </>
  );
}
