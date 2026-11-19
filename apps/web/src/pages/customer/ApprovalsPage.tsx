import { CircleCheckIcon } from 'lucide-react';
import { useCurrentUser } from '@/auth/AuthContext';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState } from '@/components/states';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

/** How approvals will work once changes can be proposed. */
export const APPROVAL_STEPS = [
  'A change to your campaigns or budget is proposed and waits here.',
  'An owner of your organization approves or rejects it.',
  'The decision is recorded permanently on the Activity page.',
];

/** Placeholder: nothing can be proposed yet, so there is never anything to approve. */
export function ApprovalsPage() {
  const { user } = useCurrentUser();

  return (
    <>
      <PageHeader
        title="Approvals"
        description="Changes that need a decision before they happen."
      />
      <div className="grid max-w-2xl gap-4">
        <EmptyState
          icon={<CircleCheckIcon className="size-8 text-muted-foreground" aria-hidden />}
          title="Nothing to approve"
          description="Proposed changes will wait here for a decision. Approvals are not available yet."
        />
        <Card>
          <CardHeader>
            <CardTitle>How approvals will work</CardTitle>
            <CardDescription>Coming soon.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              {APPROVAL_STEPS.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p className="text-sm text-muted-foreground">
              {user.org_role === 'owner'
                ? 'As an owner, you will be able to approve and reject changes.'
                : 'Only an owner of your organization will be able to approve and reject changes.'}
            </p>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
