import { Fragment, useState } from 'react';
import type { ProductListItem } from '@adnest/shared';
import { ChevronDownIcon, ShoppingBagIcon } from '@/components/icons';
import { Link } from 'react-router';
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

/**
 * The organization's copy of its store's products. Read-only: the store is the source. The
 * other half of the Campaigns page.
 */
/** One product's variants: SKU, price, the store's cost per item, what is kept, and stock. */
function Variants({ product }: { product: ProductListItem }) {
  const money = (micros: number | null) =>
    micros === null || !product.currency ? '—' : formatMoney(micros, product.currency);
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Variant</TableHead>
          <TableHead>SKU</TableHead>
          <TableHead className="text-right">Price</TableHead>
          <TableHead className="text-right">Cost per item</TableHead>
          <TableHead className="text-right">Kept after cost</TableHead>
          <TableHead className="text-right">In stock</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {product.variants.map((variant) => (
          <TableRow key={variant.external_id}>
            <TableCell>{variant.title === 'Default Title' ? 'Default' : variant.title}</TableCell>
            <TableCell className="text-muted-foreground">{variant.sku ?? '—'}</TableCell>
            <TableCell className="text-right tabular-nums">{money(variant.price_micros)}</TableCell>
            <TableCell className="text-right tabular-nums">
              {variant.unit_cost_micros === null ? (
                <span className="text-muted-foreground">Not entered</span>
              ) : (
                money(variant.unit_cost_micros)
              )}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {variant.margin_pct === null ? '—' : `${variant.margin_pct}%`}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {variant.inventory_tracked === false ? (
                <span className="text-muted-foreground">Not tracked</span>
              ) : variant.inventory_quantity === null ? (
                '—'
              ) : (
                number.format(variant.inventory_quantity)
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function ProductsPanel() {
  const [offset, setOffset] = useState(0);
  const products = useProducts({ limit: PAGE_SIZE, offset });
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <>
      <DataState query={products}>
        {(page) =>
          page.data.length === 0 ? (
            <EmptyState
              icon={<ShoppingBagIcon className="size-8 text-muted-foreground" aria-hidden />}
              title="No products yet"
              description="Connect your Shopify store and sync it in Settings, under Connections, to see your products here."
              action={
                <Button asChild variant="outline" size="sm">
                  <Link to="/settings/connections">View connections</Link>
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
                      <TableHead>Variants</TableHead>
                      <TableHead>Synced</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {page.data.map((product) => (
                      <Fragment key={product.id}>
                        <TableRow>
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
                          <TableCell>
                            {product.variants.length === 0 ? (
                              <span className="text-muted-foreground">—</span>
                            ) : (
                              <button
                                type="button"
                                aria-expanded={open.has(product.id)}
                                aria-controls={`variants-${product.id}`}
                                onClick={() => toggle(product.id)}
                                className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-xs font-medium hover:bg-foreground/5"
                              >
                                {product.variants.length}{' '}
                                {product.variants.length === 1 ? 'variant' : 'variants'}
                                <ChevronDownIcon
                                  className={`size-3.5 transition-transform ${open.has(product.id) ? 'rotate-180' : ''}`}
                                  aria-hidden
                                />
                              </button>
                            )}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">
                            {formatDateTime(product.synced_at)}
                          </TableCell>
                        </TableRow>
                        {open.has(product.id) ? (
                          <TableRow id={`variants-${product.id}`} className="hover:bg-transparent">
                            <TableCell colSpan={6} className="bg-muted/40 p-3">
                              <Variants product={product} />
                            </TableCell>
                          </TableRow>
                        ) : null}
                      </Fragment>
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
