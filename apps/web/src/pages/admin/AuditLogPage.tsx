import { useState } from 'react';
import { InfoIcon, ScrollTextIcon } from 'lucide-react';
import { Metric } from '@/components/Metric';
import { PageHeader } from '@/components/PageHeader';
import { PAGE_SIZE, Pagination } from '@/components/Pagination';
import { DataState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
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

/**
 * What an entry was about and its details, behind the info button at the end of its row, so
 * the table stays narrow enough to read without scrolling sideways.
 */
function EntryInfo({ target, metadata }: { target: string; metadata: Record<string, unknown> }) {
  const details = Object.entries(metadata);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-8 rounded-full"
          aria-label="Entry details"
        >
          <InfoIcon aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent aria-label="Entry details">
        <dl className="grid gap-3">
          <div>
            <dt className="text-xs font-medium text-muted-foreground">Target</dt>
            <dd className="mt-0.5 break-all">{target}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted-foreground">Details</dt>
            <dd className="mt-0.5">
              {details.length === 0 ? (
                '—'
              ) : (
                <ul className="grid gap-0.5">
                  {details.map(([key, value]) => (
                    <li key={key} className="break-all">
                      <span className="text-muted-foreground">{key}:</span> {String(value)}
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </div>
        </dl>
      </PopoverContent>
    </Popover>
  );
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
      <PageHeader title="Audit log" />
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
                    <TableHead className="w-12">
                      <span className="sr-only">Details</span>
                    </TableHead>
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
                      <TableCell>
                        <span className="block max-w-64 truncate" title={userLabel(entry.actor_id)}>
                          {userLabel(entry.actor_id)}
                        </span>
                      </TableCell>
                      <TableCell className="text-right">
                        <EntryInfo
                          target={
                            entry.target_type === 'user'
                              ? userLabel(entry.target_id)
                              : `${entry.target_type} ${entry.target_id ?? ''}`.trim()
                          }
                          metadata={entry.metadata}
                        />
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
