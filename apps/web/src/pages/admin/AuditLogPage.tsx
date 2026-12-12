import { useState, type ReactNode } from 'react';
import { InfoIcon, ScrollTextIcon, StoreIcon } from '@/components/icons';
import { useSearchParams } from 'react-router';
import type { ShopifyStoreLogEntry } from '@adnest/shared';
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
import { useAdminAuditLog, useAdminShopifyStores, useAdminUsers } from '@/hooks/queries';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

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

type View = 'events' | 'stores';

/** A stat card that also chooses which table the page shows. */
function ViewCard({
  selected,
  onSelect,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        'block w-full rounded-xl text-left transition-opacity focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        selected ? 'ring-2 ring-ring' : 'hover:opacity-85',
      )}
    >
      {children}
    </button>
  );
}

/**
 * Audits: the audit log, and the log of every Shopify store an organization has connected.
 * The two cards at the top choose which table is shown (`?view=stores` for the stores).
 */
export function AuditLogPage() {
  const [params, setParams] = useSearchParams();
  const view: View = params.get('view') === 'stores' ? 'stores' : 'events';
  const show = (next: View) =>
    setParams(next === 'stores' ? { view: 'stores' } : {}, { replace: true });

  const [eventsOffset, setEventsOffset] = useState(0);
  const [storesOffset, setStoresOffset] = useState(0);
  const auditLog = useAdminAuditLog({ limit: PAGE_SIZE, offset: eventsOffset });
  const stores = useAdminShopifyStores({ limit: PAGE_SIZE, offset: storesOffset });
  // Used only to show emails instead of ids; the tables still work if this fails.
  const users = useAdminUsers({ limit: 100, offset: 0 });

  const userLabel = (id: string | null) => {
    if (!id) return '—';
    const user = users.data?.data.find((candidate) => candidate.id === id);
    return user ? user.email : id;
  };

  return (
    <>
      <PageHeader title="Audits" />
      <div className="mb-6 grid max-w-2xl gap-4 sm:grid-cols-2">
        <ViewCard selected={view === 'events'} onSelect={() => show('events')}>
          <Metric
            title="Logged events"
            icon={<ScrollTextIcon className="size-4" />}
            value={auditLog.data?.total ?? 0}
            display={auditLog.data ? undefined : '—'}
          />
        </ViewCard>
        <ViewCard selected={view === 'stores'} onSelect={() => show('stores')}>
          <Metric
            title="Stores connected"
            icon={<StoreIcon className="size-4" />}
            value={stores.data?.total ?? 0}
            display={stores.data ? undefined : '—'}
          />
        </ViewCard>
      </div>

      {view === 'events' ? (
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
              <div className="overflow-hidden rounded-xl border bg-card">
                <Table aria-label="Logged events">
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
                  </TableBody>
                </Table>
              </div>
              <Pagination offset={eventsOffset} total={page.total} onChange={setEventsOffset} />
            </>
          )}
        </DataState>
      ) : (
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
              <Pagination offset={storesOffset} total={page.total} onChange={setStoresOffset} />
            </>
          )}
        </DataState>
      )}
    </>
  );
}
