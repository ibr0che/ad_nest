import { useState } from 'react';
import { ShoppingBagIcon } from 'lucide-react';
import { Link } from 'react-router';
import { Metric } from '@/components/glass/Metric';
import { PageHeader } from '@/components/PageHeader';
import { PAGE_SIZE, Pagination } from '@/components/Pagination';
import { DataState, EmptyState } from '@/components/states';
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
import { useProducts } from '@/hooks/queries';
import { formatDateTime } from '@/lib/format';
import { formatMoney } from '@/lib/money';

const number = new Intl.NumberFormat();
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The organization's copy of its store's products. Read-only: the store is the source. */
export function ProductsPage() {
  const [offset, setOffset] = useState(0);
  const products = useProducts({ limit: PAGE_SIZE, offset });

  return (
    <>
      <PageHeader
        title="Products"
        description="The products in your connected store, as of the last sync."
      />
      <div className="mb-6 max-w-xs">
        <Metric
          title="Total products"
          icon={<ShoppingBagIcon className="size-4" />}
          value={products.data?.total ?? 0}
          display={products.data ? undefined : '—'}
          tone="teal"
        />
      </div>
      <DataState query={products}>
        {(page) =>
          page.data.length === 0 ? (
            <EmptyState
              icon={<ShoppingBagIcon className="size-8 text-muted-foreground" aria-hidden />}
              title="No products yet"
              description="Connect your Shopify store and sync it on the Connections page to see your products here."
              action={
                <Button asChild variant="outline" size="sm">
                  <Link to="/app/connections">View connections</Link>
                </Button>
              }
            />
          ) : (
            <>
              <div className="rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Product</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Price from</TableHead>
                      <TableHead className="text-right">In stock</TableHead>
                      <TableHead>Synced</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {page.data.map((product) => (
                      <TableRow key={product.id}>
                        <TableCell className="font-medium">{product.title}</TableCell>
                        <TableCell>
                          <Badge variant={product.status === 'active' ? 'default' : 'secondary'}>
                            {capitalize(product.status)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {product.price_micros !== null && product.currency
                            ? formatMoney(product.price_micros, product.currency)
                            : '—'}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {product.total_inventory === null
                            ? '—'
                            : number.format(product.total_inventory)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">
                          {formatDateTime(product.synced_at)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <Pagination offset={offset} total={page.total} onChange={setOffset} />
            </>
          )
        }
      </DataState>
    </>
  );
}
