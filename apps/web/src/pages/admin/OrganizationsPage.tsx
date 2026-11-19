import { useState } from 'react';
import { PageHeader } from '@/components/PageHeader';
import { PAGE_SIZE, Pagination } from '@/components/Pagination';
import { DataState } from '@/components/states';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAdminOrganizations } from '@/hooks/queries';
import { formatDate } from '@/lib/format';

export function OrganizationsPage() {
  const [offset, setOffset] = useState(0);
  const organizations = useAdminOrganizations({ limit: PAGE_SIZE, offset });

  return (
    <>
      <PageHeader
        title="Organizations"
        description="Every customer organization on the platform."
      />
      <DataState
        query={organizations}
        isEmpty={(page) => page.data.length === 0}
        empty={{
          title: 'No organizations yet',
          description: 'Organizations appear here once they are created.',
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
                    <TableHead className="text-right">Created</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.data.map((organization) => (
                    <TableRow key={organization.id}>
                      <TableCell className="font-medium">{organization.name}</TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {organization.id}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        {formatDate(organization.created_at)}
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
    </>
  );
}
