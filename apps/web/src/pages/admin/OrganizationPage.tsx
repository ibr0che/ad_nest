import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { useCurrentUser } from '@/auth/AuthContext';
import { ArrowLeftIcon, MoreIcon, TriangleAlert } from '@/components/icons';
import { InviteUserForm } from '@/components/InviteUserForm';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  useAdminOrganizations,
  useAdminUsers,
  useDeleteOrganization,
  useInviteUser,
  useLoadSampleCampaigns,
  useRemoveSampleCampaigns,
} from '@/hooks/queries';
import { errorMessage, formatDate } from '@/lib/format';
import {
  ALL_ORGANIZATIONS,
  ALL_PEOPLE,
  byOwnerThenName,
  PeopleTable,
  usePeopleChanges,
} from './people';

/**
 * One organization, opened from the Organizations list: the people in it (owners first) with
 * their roles and access, inviting someone, its plan, its sample campaigns and deleting it.
 */
export function OrganizationPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { user: me } = useCurrentUser();
  // shortcut: found in the first 100 organizations (the API's page limit); add a request for
  // one organization when there are more.
  const organizations = useAdminOrganizations(ALL_ORGANIZATIONS);
  const people = useAdminUsers(ALL_PEOPLE);
  const changes = usePeopleChanges();
  const inviteUser = useInviteUser();
  const deleteOrganization = useDeleteOrganization();
  const loadSamples = useLoadSampleCampaigns();
  const removeSamples = useRemoveSampleCampaigns();
  const [inviting, setInviting] = useState(false);
  const [confirming, setConfirming] = useState<'delete' | 'clear' | null>(null);

  const back = (
    <Link
      to="/admin/organizations"
      className="-ml-2 mb-4 inline-flex h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-brand outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <ArrowLeftIcon className="size-4" aria-hidden />
      All organizations
    </Link>
  );

  if (organizations.isPending) {
    return (
      <>
        {back}
        <LoadingState rows={4} />
      </>
    );
  }
  if (organizations.isError) {
    return (
      <>
        {back}
        <ErrorState error={organizations.error} onRetry={() => void organizations.refetch()} />
      </>
    );
  }
  const organization = organizations.data.data.find((o) => o.id === id);
  if (!organization) {
    return (
      <>
        {back}
        <EmptyState
          title="Organization not found"
          description="It may have been deleted. Choose one from the list."
        />
      </>
    );
  }

  const members = (people.data?.data ?? [])
    .filter((person) => person.organization_id === organization.id)
    .sort(byOwnerThenName);
  const hasOwner = members.some((m) => m.org_role === 'owner' && !m.disabled_at);

  return (
    <>
      {back}
      <PageHeader
        title={organization.name}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="press" asChild>
              <Link
                to={`/admin/organizations/${organization.id}/plan`}
                state={{ name: organization.name }}
              >
                Plan
              </Link>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="press"
                  aria-label={`More actions for ${organization.name}`}
                >
                  <MoreIcon aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  disabled={loadSamples.isPending}
                  onSelect={() =>
                    loadSamples.mutate(organization.id, {
                      onSuccess: ({ count }) =>
                        toast.success(`${count} sample campaigns loaded into ${organization.name}`),
                      onError: (error) => toast.error(errorMessage(error)),
                    })
                  }
                >
                  Load sample campaigns
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setConfirming('clear')}>
                  Remove sample campaigns…
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onSelect={() => setConfirming('delete')}>
                  Delete organization…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        }
      />
      <p className="-mt-4 mb-6 text-xs text-muted-foreground">
        Created {formatDate(organization.created_at)} ·{' '}
        <span className="font-mono">{organization.id}</span>
      </p>

      <section aria-labelledby="people-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="people-heading" className="text-base font-semibold">
            People{' '}
            {people.data ? (
              <span className="font-normal text-muted-foreground tabular-nums">
                {members.length}
              </span>
            ) : null}
          </h2>
          <Button
            variant="outline"
            size="sm"
            className="press"
            aria-expanded={inviting}
            onClick={() => setInviting(!inviting)}
          >
            {inviting ? 'Cancel' : 'Invite someone'}
          </Button>
        </div>

        {people.data && !hasOwner ? (
          <p className="flex items-center gap-2 text-sm">
            <TriangleAlert className="warning-icon size-4 shrink-0" aria-hidden />
            <span>
              <span className="font-medium">No owner.</span> Invite someone: the first person
              invited becomes its owner.
            </span>
          </p>
        ) : null}

        {inviting ? (
          <div className="rounded-xl border bg-muted/40 p-4">
            <InviteUserForm
              onInvite={async ({ email, full_name }) => {
                await inviteUser.mutateAsync({
                  email,
                  ...(full_name ? { full_name } : {}),
                  organization_id: organization.id,
                });
                setInviting(false);
              }}
            />
          </div>
        ) : null}

        {people.isPending ? (
          <LoadingState rows={2} />
        ) : people.isError ? (
          <ErrorState error={people.error} onRetry={() => void people.refetch()} />
        ) : members.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody yet.</p>
        ) : (
          <div className="overflow-hidden rounded-xl border bg-card">
            <PeopleTable
              people={members}
              label={`People in ${organization.name}`}
              meId={me.id}
              saving={changes.saving}
              onChange={changes.request}
            />
          </div>
        )}
      </section>

      {changes.dialog}

      <AlertDialog
        open={confirming === 'delete'}
        onOpenChange={(open) => !open && setConfirming(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {organization.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This cannot be undone. Only an organization with no users can be deleted; its audit
              history is kept.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteOrganization.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteOrganization.isPending}
              onClick={(event) => {
                // Keep the dialog open until the request settles.
                event.preventDefault();
                deleteOrganization.mutate(organization.id, {
                  onSuccess: () => {
                    toast.success(`${organization.name} deleted`);
                    void navigate('/admin/organizations', { replace: true });
                  },
                  onError: (error) => toast.error(errorMessage(error)),
                  onSettled: () => setConfirming(null),
                });
              }}
            >
              {deleteOrganization.isPending ? 'Deleting…' : 'Delete organization'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={confirming === 'clear'}
        onOpenChange={(open) => !open && setConfirming(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove sample campaigns from {organization.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The four sample campaigns are deleted with their change requests (waiting and
              history), figures and ad drafts. Real campaigns are not touched. The audit log keeps
              its entries.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removeSamples.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={removeSamples.isPending}
              onClick={(event) => {
                // Keep the dialog open until the request settles.
                event.preventDefault();
                removeSamples.mutate(organization.id, {
                  onSuccess: ({ count, requests }) =>
                    toast.success(
                      count === 0
                        ? `${organization.name} had no sample campaigns`
                        : `${count} sample campaigns and ${requests} change requests removed from ${organization.name}`,
                    ),
                  onError: (error) => toast.error(errorMessage(error)),
                  onSettled: () => setConfirming(null),
                });
              }}
            >
              {removeSamples.isPending ? 'Removing…' : 'Remove samples'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
