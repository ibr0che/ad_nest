import type { ReactNode } from 'react';
import { ArrowRightIcon, CheckIcon, RefreshCwIcon } from '@/components/icons';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** Small pieces shared by the Google Ads and Shopify cards on the Connections page. */

/** A link to the page that shows what a connection brought in. The whole row is the link. */
export function SyncedPageLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="group/link flex items-center justify-between gap-3 rounded-xl border bg-background px-4 py-3 text-sm font-medium transition-colors hover:border-primary/50 hover:bg-primary/5 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      {children}
      <ArrowRightIcon
        className="size-4 shrink-0 text-muted-foreground transition-transform group-hover/link:translate-x-1 group-hover/link:text-primary motion-reduce:transform-none"
        aria-hidden
      />
    </Link>
  );
}

/** "Sync now", with an arrow that turns while the sync runs. */
export function SyncButton({
  syncing,
  disabled,
  onClick,
}: {
  syncing: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Button size="sm" disabled={disabled} onClick={onClick}>
      <RefreshCwIcon
        className={cn(syncing && 'animate-spin motion-reduce:animate-none')}
        aria-hidden
      />
      {syncing ? 'Syncing…' : 'Sync now'}
    </Button>
  );
}

/** What connecting brings, shown on a card that is not connected yet. */
export function Benefits({ items }: { items: string[] }) {
  return (
    <ul className="space-y-2 text-sm">
      {items.map((item) => (
        <li key={item} className="flex items-start gap-2">
          <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
            <CheckIcon className="size-3" aria-hidden />
          </span>
          <span className="text-muted-foreground">{item}</span>
        </li>
      ))}
    </ul>
  );
}
