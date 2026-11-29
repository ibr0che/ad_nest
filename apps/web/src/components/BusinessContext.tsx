import { BuildingIcon } from 'lucide-react';
import { useCurrentUser } from '@/auth/AuthContext';
import { useConnections } from '@/hooks/queries';
import { cn } from '@/lib/utils';

/**
 * Which business, Google Ads account and Shopify store an action applies to, shown where
 * changes to money are decided. Every action is still scoped by the API to the caller's
 * own organization and its connected account; this only makes it visible.
 */
export function BusinessContext({ className }: { className?: string }) {
  const { organization } = useCurrentUser();
  const connections = useConnections();
  if (!organization) return null;
  const list = connections.data?.data ?? [];
  const google = list.find((c) => c.provider === 'google_ads');
  const shopify = list.find((c) => c.provider === 'shopify');
  const name = (c: (typeof list)[number] | undefined) =>
    c ? (c.account_name ?? c.external_account_id ?? 'connected') : 'not connected';

  return (
    <p
      className={cn(
        'flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground',
        className,
      )}
      aria-label="Business these changes apply to"
    >
      <BuildingIcon className="size-4" aria-hidden />
      <span className="font-medium text-foreground">{organization.name}</span>
      <span aria-hidden>·</span>
      <span>Google Ads: {name(google)}</span>
      <span aria-hidden>·</span>
      <span>Shopify: {name(shopify)}</span>
    </p>
  );
}
