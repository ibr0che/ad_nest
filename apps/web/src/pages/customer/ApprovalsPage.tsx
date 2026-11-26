import { useState } from 'react';
import { CircleCheckIcon, ClockIcon, ListChecksIcon } from 'lucide-react';
import { toast } from 'sonner';
import type { ApprovalRequest } from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { Metric } from '@/components/glass/Metric';
import { PageHeader } from '@/components/PageHeader';
import { PAGE_SIZE, Pagination } from '@/components/Pagination';
import { DataState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useApprovals, useDecideApproval, useMemberNames } from '@/hooks/queries';
import { describeApproval } from '@/lib/approvals';
import { errorMessage, formatDateTime } from '@/lib/format';

/** The most waiting requests shown at once; deciding some brings the next ones in. */
const PENDING_LIMIT = 100;

export function ApprovalsPage() {
  const { user } = useCurrentUser();
  const isOwner = user.org_role === 'owner';
  const [offset, setOffset] = useState(0);
  const pending = useApprovals({ state: 'pending', limit: PENDING_LIMIT, offset: 0 });
  const decided = useApprovals({ state: 'decided', limit: PAGE_SIZE, offset });
  const { nameOf } = useMemberNames();
  const decide = useDecideApproval();

  function decideRequest(request: ApprovalRequest, decision: 'approve' | 'reject') {
    decide.mutate(
      { id: request.id, input: { decision } },
      {
        onSuccess: () =>
          toast.success(decision === 'approve' ? 'Approved and applied' : 'Rejected'),
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  }

  return (
    <>
      <PageHeader
        title="Approvals"
        description="Changes that need an owner's decision before they happen."
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <Metric
          title="Waiting"
          icon={<ClockIcon className="size-4" />}
          value={pending.data?.total ?? 0}
          display={pending.data ? undefined : '—'}
          tone={pending.data && pending.data.total > 0 ? 'coral' : 'primary'}
        />
        <Metric
          title="Decided"
          icon={<ListChecksIcon className="size-4" />}
          value={decided.data?.total ?? 0}
          display={decided.data ? undefined : '—'}
        />
        <Metric
          title="You can decide"
          icon={<CircleCheckIcon className="size-4" />}
          display={isOwner ? 'Yes' : 'No'}
          tone="teal"
        />
      </div>

      <section aria-labelledby="pending-heading" className="mb-8">
        <h2 id="pending-heading" className="mb-3 text-lg font-medium">
          Waiting for a decision
        </h2>
        <DataState
          query={pending}
          loadingRows={2}
          isEmpty={(page) => page.data.length === 0}
          empty={{
            title: 'Nothing to approve',
            description: 'Changes proposed from the Campaigns page wait here for a decision.',
          }}
        >
          {(page) => (
            <>
              {page.total > page.data.length ? (
                <p className="mb-3 text-sm text-muted-foreground">
                  Showing the {page.data.length} most recent of {page.total} waiting requests.
                  Decide some to see the rest.
                </p>
              ) : null}
              <ul className="space-y-3">
                {page.data.map((request) => (
                  <li
                    key={request.id}
                    className="flex flex-wrap items-center justify-between gap-4 rounded-lg border p-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="font-medium">{describeApproval(request)}</p>
                      <p className="text-sm text-muted-foreground">
                        {request.campaign_name} · proposed by {nameOf(request.requested_by)} ·{' '}
                        {formatDateTime(request.created_at)}
                      </p>
                      {request.note ? <p className="text-sm">“{request.note}”</p> : null}
                    </div>
                    {isOwner ? (
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          disabled={decide.isPending}
                          aria-label={`Approve: ${describeApproval(request)} (${request.campaign_name})`}
                          onClick={() => decideRequest(request, 'approve')}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={decide.isPending}
                          aria-label={`Reject: ${describeApproval(request)} (${request.campaign_name})`}
                          onClick={() => decideRequest(request, 'reject')}
                        >
                          Reject
                        </Button>
                      </div>
                    ) : (
                      <Badge variant="secondary">Waiting for an owner</Badge>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </DataState>
        {isOwner ? null : (
          <p className="mt-3 text-sm text-muted-foreground">
            Only an owner of your organization can approve or reject changes.
          </p>
        )}
      </section>

      <section aria-labelledby="history-heading">
        <h2 id="history-heading" className="mb-3 text-lg font-medium">
          History
        </h2>
        <DataState
          query={decided}
          loadingRows={2}
          isEmpty={(page) => page.data.length === 0}
          empty={{ title: 'No decisions yet' }}
        >
          {(page) => (
            <>
              <div className="rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Decided</TableHead>
                      <TableHead>Campaign</TableHead>
                      <TableHead>Change</TableHead>
                      <TableHead>Decision</TableHead>
                      <TableHead>By</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {page.data.map((request) => (
                      <TableRow key={request.id}>
                        <TableCell className="whitespace-nowrap tabular-nums">
                          {request.decided_at ? formatDateTime(request.decided_at) : '—'}
                        </TableCell>
                        <TableCell className="font-medium">{request.campaign_name}</TableCell>
                        <TableCell className="text-muted-foreground">
                          {describeApproval(request)}
                        </TableCell>
                        <TableCell>
                          <Badge variant={request.status === 'approved' ? 'default' : 'secondary'}>
                            {request.status === 'approved' ? 'Approved' : 'Rejected'}
                          </Badge>
                        </TableCell>
                        <TableCell>{nameOf(request.decided_by)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <Pagination offset={offset} total={page.total} onChange={setOffset} />
            </>
          )}
        </DataState>
      </section>
    </>
  );
}
