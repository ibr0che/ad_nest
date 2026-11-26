import { useState } from 'react';
import { ScrollTextIcon } from 'lucide-react';
import { Metric } from '@/components/glass/Metric';
import { PageHeader } from '@/components/PageHeader';
import { PAGE_SIZE, Pagination } from '@/components/Pagination';
import { DataState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAdminAuditLog, useAdminUsers } from '@/hooks/queries';
import { formatDateTime } from '@/lib/format';

function formatMetadata(metadata: Record<string, unknown>): string {
  const entries = Object.entries(metadata);
  if (entries.length === 0) return '—';
  return entries.map(([key, value]) => `${key}: ${String(value)}`).join(', ');
}

export function AuditLogPage() {
  const [offset, setOffset] = useState(0);
  const auditLog = useAdminAuditLog({ limit: PAGE_SIZE, offset });
  // Used only to show names instead of ids; the table still works if this fails.
  const users = useAdminUsers({ limit: 100, offset: 0 });

  const userLabel = (id: string | null) => {
    if (!id) return '—';
    const user = users.data?.data.find((candidate) => candidate.id === id);
    return user ? user.email : id;
  };

  return (
    <>
      <PageHeader
        title="Audit log"
        description="A permanent record of every change made through the platform."
      />
      <div className="mb-6 max-w-xs">
        <Metric
          title="Logged events"
          icon={<ScrollTextIcon className="size-4" />}
          value={auditLog.data?.total ?? 0}
          display={auditLog.data ? undefined : '—'}
        />
      </div>
      <DataState
        query={auditLog}
        isEmpty={(page) => page.data.length === 0}
        empty={{
          title: 'No activity yet',
          description: 'Changes to users and roles are recorded here as they happen.',
        }}
      >
        {(page) => (
          <>
            <div className="rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>When</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>By</TableHead>
                    <TableHead>Target</TableHead>
                    <TableHead>Details</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.data.map((entry) => (
                    <TableRow key={entry.id}>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {formatDateTime(entry.created_at)}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-mono">
                          {entry.action}
                        </Badge>
                      </TableCell>
                      <TableCell>{userLabel(entry.actor_id)}</TableCell>
                      <TableCell>
                        {entry.target_type === 'user'
                          ? userLabel(entry.target_id)
                          : `${entry.target_type} ${entry.target_id ?? ''}`.trim()}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {formatMetadata(entry.metadata)}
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
