import { useState } from 'react';
import { StoreIcon } from 'lucide-react';
import type { ShopifyStoreLogEntry } from '@adnest/shared';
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
import { useAdminShopifyStores, useAdminUsers } from '@/hooks/queries';
import { formatDateTime } from '@/lib/format';

const STATUS: Record<
  ShopifyStoreLogEntry['status'],
  { label: string; variant: 'secondary' | 'destructive' | 'outline' }
> = {
  connected: { label: 'Connected', variant: 'secondary' },
  error: { label: 'Needs reconnecting', variant: 'destructive' },
  disconnected: { label: 'Disconnected', variant: 'outline' },
};

/** Every Shopify store address an organization has connected, kept after disconnecting. */
export function ShopifyStoresPage() {
  const [offset, setOffset] = useState(0);
  const stores = useAdminShopifyStores({ limit: PAGE_SIZE, offset });
  // Used only to show emails instead of ids; the table still works if this fails.
  const users = useAdminUsers({ limit: 100, offset: 0 });

  const userLabel = (id: string | null) => {
    if (!id) return '—';
    return users.data?.data.find((candidate) => candidate.id === id)?.email ?? id;
  };

  return (
    <>
      <PageHeader title="Shopify stores" />
      <div className="mb-6 max-w-xs">
        <Metric
          title="Stores logged"
          icon={<StoreIcon className="size-4" />}
          value={stores.data?.total ?? 0}
          display={stores.data ? undefined : '—'}
        />
      </div>
      <DataState
        query={stores}
        isEmpty={(page) => page.data.length === 0}
        empty={{
          title: 'No stores yet',
          description: 'Each store address is recorded here once an owner connects it.',
        }}
      >
        {(page) => (
          <>
            <div className="rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Store</TableHead>
                    <TableHead>Organization</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>First connected</TableHead>
                    <TableHead>Last connected</TableHead>
                    <TableHead className="text-right">Times</TableHead>
                    <TableHead>Last connected by</TableHead>
                    <TableHead>Disconnected</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.data.map((entry) => (
                    <TableRow key={entry.id}>
                      <TableCell className="font-mono">{entry.shop}</TableCell>
                      <TableCell>{entry.organization_name ?? entry.organization_id}</TableCell>
                      <TableCell>
                        <Badge variant={STATUS[entry.status].variant}>
                          {STATUS[entry.status].label}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {formatDateTime(entry.first_connected_at)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {formatDateTime(entry.last_connected_at)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {entry.times_connected}
                      </TableCell>
                      <TableCell>{userLabel(entry.last_connected_by)}</TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {entry.disconnected_at ? formatDateTime(entry.disconnected_at) : '—'}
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
