import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Building2Icon } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { toast } from 'sonner';
import type { Organization } from '@adnest/shared';
import { FormError, FormField } from '@/components/FormField';
import { Metric } from '@/components/glass/Metric';
import { PageHeader } from '@/components/PageHeader';
import { PAGE_SIZE, Pagination } from '@/components/Pagination';
import { DataState } from '@/components/states';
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
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  useAdminOrganizations,
  useCreateOrganization,
  useDeleteOrganization,
  useLoadSampleCampaigns,
} from '@/hooks/queries';
import { organizationNameSchema, type OrganizationNameValues } from '@/lib/formSchemas';
import { errorMessage, formatDate } from '@/lib/format';

function CreateOrganizationCard() {
  const createOrganization = useCreateOrganization();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<OrganizationNameValues>({
    resolver: zodResolver(organizationNameSchema),
    defaultValues: { name: '' },
  });

  const onSubmit = form.handleSubmit(async ({ name }) => {
    setFormError(null);
    try {
      const organization = await createOrganization.mutateAsync({ name });
      toast.success(`${organization.name} created`);
      form.reset();
    } catch (error) {
      setFormError(errorMessage(error));
    }
  });

  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle>New organization</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <div className="max-w-sm">
            <FormField
              label="Name"
              autoComplete="off"
              error={form.formState.errors.name?.message}
              {...form.register('name')}
            />
          </div>
          <FormError message={formError} />
          <Button type="submit" disabled={form.formState.isSubmitting}>
            {form.formState.isSubmitting ? 'Creating…' : 'Create organization'}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

export function OrganizationsPage() {
  const [offset, setOffset] = useState(0);
  const [toDelete, setToDelete] = useState<Organization | null>(null);
  const organizations = useAdminOrganizations({ limit: PAGE_SIZE, offset });
  const deleteOrganization = useDeleteOrganization();
  const loadSamples = useLoadSampleCampaigns();

  function loadSampleCampaigns(organization: Organization) {
    loadSamples.mutate(organization.id, {
      onSuccess: ({ count }) =>
        toast.success(`${count} sample campaigns loaded into ${organization.name}`),
      onError: (error) => toast.error(errorMessage(error)),
    });
  }

  function confirmDelete() {
    if (!toDelete) return;
    deleteOrganization.mutate(toDelete.id, {
      onSuccess: () => toast.success(`${toDelete.name} deleted`),
      onError: (error) => toast.error(errorMessage(error)),
      onSettled: () => setToDelete(null),
    });
  }

  return (
    <>
      <PageHeader title="Organizations" />
      <div className="mb-6 max-w-xs">
        <Metric
          title="Total organizations"
          icon={<Building2Icon className="size-4" />}
          value={organizations.data?.total ?? 0}
          display={organizations.data ? undefined : '—'}
        />
      </div>
      <CreateOrganizationCard />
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
            <div className="rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>ID</TableHead>
                    <TableHead>Created</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.data.map((organization) => (
                    <TableRow key={organization.id}>
                      <TableCell className="font-medium">{organization.name}</TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {organization.id}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {formatDate(organization.created_at)}
                      </TableCell>
                      <TableCell className="space-x-2 text-right whitespace-nowrap">
                        <Button variant="outline" size="sm" asChild>
                          <Link
                            to={`/admin/organizations/${organization.id}/plan`}
                            state={{ name: organization.name }}
                            aria-label={`Plan for ${organization.name}`}
                          >
                            Plan
                          </Link>
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={loadSamples.isPending}
                          aria-label={`Load sample campaigns into ${organization.name}`}
                          onClick={() => loadSampleCampaigns(organization)}
                        >
                          Load samples
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={deleteOrganization.isPending}
                          aria-label={`Delete ${organization.name}`}
                          onClick={() => setToDelete(organization)}
                        >
                          Delete
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <Pagination offset={offset} total={page.total} onChange={setOffset} />
          </>
        )}
      </DataState>

      <AlertDialog open={toDelete !== null} onOpenChange={(open) => !open && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {toDelete?.name}?</AlertDialogTitle>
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
                confirmDelete();
              }}
            >
              {deleteOrganization.isPending ? 'Deleting…' : 'Delete organization'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
