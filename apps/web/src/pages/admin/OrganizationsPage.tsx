import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { useCurrentUser } from '@/auth/AuthContext';
import { FormError, FormField } from '@/components/FormField';
import { ChevronRightIcon, TriangleAlert } from '@/components/icons';
import { PageHeader } from '@/components/PageHeader';
import { PAGE_SIZE, Pagination } from '@/components/Pagination';
import { DataState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAdminOrganizations, useAdminUsers, useCreateOrganization } from '@/hooks/queries';
import { inviteSchema } from '@/lib/formSchemas';
import { errorMessage, formatDate } from '@/lib/format';
import { ALL_PEOPLE, byOwnerThenName, PeopleTable, usePeopleChanges } from './people';

/**
 * Organizations: create one (with its owner, invited at the same time, so none starts without
 * one), and every organization with its owner and how many people it has. Each row opens the
 * organization's own page, where its people are managed. Customers left in no organization
 * are listed at the end; AdNest's admins are not listed.
 */

const newOrganizationSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(120, 'Use 120 characters or fewer'),
  ownerEmail: inviteSchema.shape.email,
  ownerName: inviteSchema.shape.fullName,
});
type NewOrganizationValues = z.infer<typeof newOrganizationSchema>;

/** Name the organization and its owner; both are created (the owner invited) in one step. */
function NewOrganizationCard() {
  const createOrganization = useCreateOrganization();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<NewOrganizationValues>({
    resolver: zodResolver(newOrganizationSchema),
    defaultValues: { name: '', ownerEmail: '', ownerName: '' },
  });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit(async ({ name, ownerEmail, ownerName }) => {
    setFormError(null);
    try {
      const { organization, owner } = await createOrganization.mutateAsync({
        name,
        owner: { email: ownerEmail, ...(ownerName ? { full_name: ownerName } : {}) },
      });
      toast.success(`${organization.name} created; ${owner.email} invited as its owner`);
      form.reset();
    } catch (error) {
      setFormError(errorMessage(error));
    }
  });

  return (
    <Card className="mb-8">
      <CardHeader>
        <CardTitle>New organization</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <FormField
              label="Organization name"
              autoComplete="off"
              error={errors.name?.message}
              {...form.register('name')}
            />
            <FormField
              label="Owner's email"
              type="email"
              autoComplete="off"
              error={errors.ownerEmail?.message}
              {...form.register('ownerEmail')}
            />
            <FormField
              label="Owner's name (optional)"
              autoComplete="off"
              error={errors.ownerName?.message}
              {...form.register('ownerName')}
            />
          </div>
          <p className="text-sm text-muted-foreground">
            The owner gets an email to choose a password. If the invitation cannot be sent, the
            organization is not created.
          </p>
          <FormError message={formError} />
          <Button type="submit" className="press" disabled={form.formState.isSubmitting}>
            {form.formState.isSubmitting ? 'Creating…' : 'Create and invite owner'}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

export function OrganizationsPage() {
  const { user: me } = useCurrentUser();
  const [offset, setOffset] = useState(0);
  const organizations = useAdminOrganizations({ limit: PAGE_SIZE, offset });
  const people = useAdminUsers(ALL_PEOPLE);
  const changes = usePeopleChanges();

  const customers = (people.data?.data ?? []).filter((person) => person.role !== 'admin');
  const peopleIn = (organizationId: string | null) =>
    customers.filter((person) => person.organization_id === organizationId).sort(byOwnerThenName);
  const noOrganization = peopleIn(null);

  return (
    <>
      <PageHeader title="Organizations" signature />
      <NewOrganizationCard />
      <DataState
        query={organizations}
        isEmpty={(page) => page.data.length === 0}
        empty={{
          title: 'No organizations yet',
          description: 'Organizations appear here when someone signs up or you create one.',
        }}
      >
        {(page) => (
          <>
            <p className="mb-3 text-sm text-muted-foreground">
              <span className="tabular-nums">{page.total}</span>{' '}
              {page.total === 1 ? 'organization' : 'organizations'}
              {people.data ? (
                <>
                  {' · '}
                  <span className="tabular-nums">{customers.length}</span>{' '}
                  {customers.length === 1 ? 'person' : 'people'}
                </>
              ) : null}
            </p>
            <div className="overflow-hidden rounded-xl border bg-card">
              <Table aria-label="Organizations" data-stack>
                <TableHeader>
                  <TableRow>
                    <TableHead>Organization</TableHead>
                    <TableHead>Owner</TableHead>
                    <TableHead className="w-24 text-right">People</TableHead>
                    <TableHead className="w-36">Created</TableHead>
                    <TableHead className="w-10">
                      <span className="sr-only">Open</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.data.map((organization) => {
                    const members = peopleIn(organization.id);
                    const owner = members.find((m) => m.org_role === 'owner' && !m.disabled_at);
                    return (
                      // The name is the row's link; it stretches over the whole row.
                      <TableRow key={organization.id} className="relative cursor-pointer">
                        <TableCell className="font-medium">
                          <Link
                            to={`/admin/organizations/${organization.id}`}
                            className="outline-none after:absolute after:inset-0 focus-visible:after:ring-3 focus-visible:after:ring-ring/50 focus-visible:after:ring-inset"
                          >
                            {organization.name}
                          </Link>
                        </TableCell>
                        <TableCell data-label="Owner">
                          {!people.data ? (
                            <span className="text-muted-foreground">…</span>
                          ) : owner ? (
                            <span className="text-muted-foreground">{owner.email}</span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              <TriangleAlert className="warning-icon size-4" aria-hidden />
                              No owner
                            </span>
                          )}
                        </TableCell>
                        <TableCell data-label="People" className="text-right tabular-nums">
                          {people.data ? members.length : '…'}
                        </TableCell>
                        <TableCell data-label="Created" className="whitespace-nowrap">
                          {formatDate(organization.created_at)}
                        </TableCell>
                        <TableCell className="text-right">
                          <ChevronRightIcon
                            className="inline size-4 text-muted-foreground"
                            aria-hidden
                          />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            <Pagination offset={offset} total={page.total} onChange={setOffset} />
          </>
        )}
      </DataState>

      {noOrganization.length > 0 ? (
        <section aria-label="Not in an organization" className="mt-8">
          <h2 className="mb-1 text-base font-semibold">Not in an organization</h2>
          <p className="mb-3 text-sm text-muted-foreground">
            Customers removed from their organization. Invite one into an organization to place them
            again.
          </p>
          <div className="overflow-hidden rounded-xl border bg-card">
            <PeopleTable
              people={noOrganization}
              label="People in no organization"
              meId={me.id}
              saving={changes.saving}
              onChange={changes.request}
            />
          </div>
        </section>
      ) : null}
      {changes.dialog}
    </>
  );
}
