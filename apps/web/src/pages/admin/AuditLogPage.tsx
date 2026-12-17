import { Fragment, useState, type ReactNode } from 'react';
import { InfoIcon } from '@/components/icons';
import { useSearchParams } from 'react-router';
import type { ApprovalRequest, ShopifyStoreLogEntry } from '@adnest/shared';
import { LocalNav } from '@/components/LocalNav';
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
import {
  useAdminAuditLog,
  useAdminAutomaticChanges,
  useAdminOrganizations,
  useAdminShopifyStores,
  useAdminUsers,
} from '@/hooks/queries';
import { describeApproval } from '@/lib/approvals';
import { byDay, DECISIONS, ROUTINE, timeOnly } from '@/lib/auditDisplay';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { ALL_ORGANIZATIONS } from './people';

/**
 * A row's details, behind the info button at the end of the row, so the table stays narrow
 * enough to read without scrolling sideways.
 */
function RowInfo({ label, items }: { label: string; items: Array<[string, ReactNode]> }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="size-8" aria-label={label}>
          <InfoIcon aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent aria-label={label}>
        <dl className="grid gap-3">
          {items.map(([term, value]) => (
            <div key={term}>
              <dt className="text-xs font-medium text-muted-foreground">{term}</dt>
              <dd className="mt-0.5 break-all">{value}</dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  );
}

function metadataList(metadata: Record<string, unknown>): ReactNode {
  const details = Object.entries(metadata);
  if (details.length === 0) return '—';
  return (
    <ul className="grid gap-0.5">
      {details.map(([key, value]) => (
        <li key={key} className="break-all">
          <span className="text-muted-foreground">{key}:</span> {String(value)}
        </li>
      ))}
    </ul>
  );
}

const STORE_STATUS: Record<ShopifyStoreLogEntry['status'], string> = {
  connected: 'Connected',
  error: 'Needs reconnecting',
  disconnected: 'Disconnected',
};

type View = 'customers' | 'automatic' | 'admins' | 'stores';

// The tabs. Shopify stores is part of Customers: it has its own address (`?view=stores`)
// and shows under the Customers tab.
const TABS: Array<{ view: View; label: string }> = [
  { view: 'customers', label: 'Customers' },
  { view: 'automatic', label: 'Autopilot & AI' },
  { view: 'admins', label: 'Admins' },
];
const VIEWS: View[] = ['customers', 'automatic', 'admins', 'stores'];
const viewPath = (view: View) =>
  view === 'customers' ? '/admin/audit-log' : `/admin/audit-log?view=${view}`;

const EMPTY = {
  customers: {
    title: 'Nothing yet',
    description: 'What customers do themselves (changes, invitations, settings) appears here.',
  },
  admins: {
    title: 'Nothing yet',
    description: 'What AdNest admins do (organizations, plans, people) appears here.',
  },
};

/** Who looks after the users' names in a table (the log keeps ids). */
type UserLabel = (id: string | null) => string;

/**
 * Audits, in three tabs: Customers (what they did themselves, and the Shopify stores they
 * connected); Autopilot & AI (what happened without a person: Autopilot, the AI on its own
 * and AdNest's rules); and Admins (what AdNest's admins did). Customers' and admins' views are
 * the audit log; automatic work is read from the change requests, which record it.
 */
export function AuditLogPage() {
  const [params] = useSearchParams();
  const asked = params.get('view');
  const view: View = VIEWS.includes(asked as View) ? (asked as View) : 'customers';
  const tab = view === 'stores' ? 'customers' : view;
  // Used only to show emails instead of ids; the tables still work if this fails.
  const users = useAdminUsers({ limit: 100, offset: 0 });
  const userLabel: UserLabel = (id) => {
    if (!id) return '—';
    const user = users.data?.data.find((candidate) => candidate.id === id);
    return user ? user.email : id;
  };

  return (
    <>
      <PageHeader title="Audits" />
      <LocalNav
        label="Audit views"
        className="mb-6"
        items={TABS.map((t) => ({
          to: viewPath(t.view),
          label: t.label,
          current: t.view === tab,
        }))}
      />
      {tab === 'customers' ? (
        <LocalNav
          label="Customer audits"
          className="mb-4"
          items={[
            { to: viewPath('customers'), label: 'Activity', current: view === 'customers' },
            { to: viewPath('stores'), label: 'Shopify stores', current: view === 'stores' },
          ]}
        />
      ) : null}
      {view === 'automatic' ? (
        <AutomaticView />
      ) : view === 'stores' ? (
        <StoresView userLabel={userLabel} />
      ) : (
        <EventsView key={view} by={view} userLabel={userLabel} />
      )}
    </>
  );
}

/** The audit log, only admins' or only customers' entries. */
function EventsView({ by, userLabel }: { by: 'admins' | 'customers'; userLabel: UserLabel }) {
  const [offset, setOffset] = useState(0);
  const auditLog = useAdminAuditLog({ limit: PAGE_SIZE, offset, by });
  return (
    <DataState query={auditLog} isEmpty={(page) => page.data.length === 0} empty={EMPTY[by]}>
      {(page) => (
        <>
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table aria-label="Logged events">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-28">Time</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>By</TableHead>
                  <TableHead className="w-12">
                    <span className="sr-only">Details</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {byDay(page.data).map(({ day, entries }) => (
                  <Fragment key={day}>
                    <TableRow className="hover:bg-transparent">
                      <TableCell
                        colSpan={4}
                        className="bg-muted/50 py-1.5 text-xs font-semibold text-muted-foreground"
                      >
                        {day}
                      </TableCell>
                    </TableRow>
                    {entries.map((entry) => (
                      <TableRow
                        key={entry.id}
                        className={cn(ROUTINE.has(entry.action) && 'text-muted-foreground')}
                      >
                        <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">
                          {timeOnly.format(new Date(entry.created_at))}
                        </TableCell>
                        <TableCell>
                          <span
                            className={cn(
                              'font-mono text-xs',
                              DECISIONS.has(entry.action) && 'font-semibold text-foreground',
                            )}
                          >
                            {entry.action}
                          </span>
                        </TableCell>
                        <TableCell>
                          <span
                            className="block max-w-64 truncate"
                            title={userLabel(entry.actor_id)}
                          >
                            {userLabel(entry.actor_id)}
                          </span>
                        </TableCell>
                        <TableCell className="text-right">
                          <RowInfo
                            label="Entry details"
                            items={[
                              [
                                'Target',
                                entry.target_type === 'user'
                                  ? userLabel(entry.target_id)
                                  : `${entry.target_type} ${entry.target_id ?? ''}`.trim(),
                              ],
                              ['Details', metadataList(entry.metadata)],
                            ]}
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination offset={offset} total={page.total} onChange={setOffset} />
        </>
      )}
    </DataState>
  );
}

/** Who proposed an automatic change. */
function proposer(request: ApprovalRequest): string {
  if (request.requested_by) return 'A person';
  return request.source === 'rule' ? "AdNest's rules" : 'Autopilot (AI)';
}

/** What became of it; the colour always sits beside its word. */
function Outcome({ request }: { request: ApprovalRequest }) {
  if (request.status === 'pending') return <Badge variant="secondary">Waiting for an owner</Badge>;
  if (request.status === 'rejected') return <Badge variant="destructive">Rejected</Badge>;
  return request.decided_mode === 'autopilot' ? (
    <Badge variant="success">Applied by Autopilot</Badge>
  ) : (
    <Badge variant="success">Approved by an owner</Badge>
  );
}

/** Changes Autopilot, the AI on its own or AdNest's rules proposed, or Autopilot applied. */
function AutomaticView() {
  const [offset, setOffset] = useState(0);
  const changes = useAdminAutomaticChanges({ limit: PAGE_SIZE, offset });
  // Names only; the table still works without them.
  const organizations = useAdminOrganizations(ALL_ORGANIZATIONS);
  const organizationName = (id: string) =>
    organizations.data?.data.find((o) => o.id === id)?.name ?? id;

  return (
    <DataState
      query={changes}
      isEmpty={(page) => page.data.length === 0}
      empty={{
        title: 'Nothing automatic yet',
        description:
          'Changes Autopilot or AdNest proposes on its own, and those Autopilot applies, appear here.',
      }}
    >
      {(page) => (
        <>
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table aria-label="Automatic changes" data-stack>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-28">Time</TableHead>
                  <TableHead>Change</TableHead>
                  <TableHead>Organization</TableHead>
                  <TableHead>Proposed by</TableHead>
                  <TableHead>Outcome</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {byDay(page.data).map(({ day, entries }) => (
                  <Fragment key={day}>
                    <TableRow className="hover:bg-transparent">
                      <TableCell
                        colSpan={5}
                        className="bg-muted/50 py-1.5 text-xs font-semibold text-muted-foreground"
                      >
                        {day}
                      </TableCell>
                    </TableRow>
                    {entries.map((request) => (
                      <TableRow key={request.id}>
                        <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">
                          {timeOnly.format(new Date(request.created_at))}
                        </TableCell>
                        <TableCell data-label="Change" className="max-w-md whitespace-normal">
                          <span
                            className={cn(request.decided_mode === 'autopilot' && 'font-semibold')}
                          >
                            {describeApproval(request)}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {request.campaign_name}
                          </span>
                        </TableCell>
                        <TableCell data-label="Organization">
                          {organizationName(request.organization_id)}
                        </TableCell>
                        <TableCell data-label="Proposed by">{proposer(request)}</TableCell>
                        <TableCell data-label="Outcome">
                          <Outcome request={request} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination offset={offset} total={page.total} onChange={setOffset} />
        </>
      )}
    </DataState>
  );
}

/** Every Shopify store an organization has connected. */
function StoresView({ userLabel }: { userLabel: UserLabel }) {
  const [offset, setOffset] = useState(0);
  const stores = useAdminShopifyStores({ limit: PAGE_SIZE, offset });
  return (
    <DataState
      query={stores}
      isEmpty={(page) => page.data.length === 0}
      empty={{
        title: 'No stores yet',
        description: 'Each Shopify store is recorded here once an owner connects it.',
      }}
    >
      {(page) => (
        <>
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table aria-label="Shopify stores">
              <TableHeader>
                <TableRow>
                  <TableHead>Last connected</TableHead>
                  <TableHead>Store</TableHead>
                  <TableHead>Organization</TableHead>
                  <TableHead className="w-12">
                    <span className="sr-only">Details</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.data.map((store) => (
                  <TableRow key={store.id}>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {formatDateTime(store.last_connected_at)}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="font-mono">
                        {store.shop}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <span
                        className="block max-w-64 truncate"
                        title={store.organization_name ?? store.organization_id}
                      >
                        {store.organization_name ?? store.organization_id}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      <RowInfo
                        label="Store details"
                        items={[
                          ['Status', STORE_STATUS[store.status]],
                          ['First connected', formatDateTime(store.first_connected_at)],
                          ['Times connected', store.times_connected],
                          ['Last connected by', userLabel(store.last_connected_by)],
                          [
                            'Disconnected',
                            store.disconnected_at ? formatDateTime(store.disconnected_at) : '—',
                          ],
                        ]}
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
  );
}
