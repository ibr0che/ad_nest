import { Link } from 'react-router';
import { useCurrentUser } from '@/auth/AuthContext';
import { ArrowRightIcon, PlugIcon } from '@/components/icons';
import { Card } from '@/components/ui/card';
import { useConnections } from '@/hooks/queries';
import { CONNECTIONS_PATH } from '@/pages/settings/sections';

/**
 * On the Overview: Connections lives in Settings, so with nothing connected the way there is
 * shown here. Renders nothing once something is connected. A connection that stops working,
 * or a sync that fails, is in the attention card, whose Review link goes to the same place.
 */
export function ConnectionsNote({ className }: { className?: string }) {
  const { user } = useCurrentUser();
  const connections = useConnections();
  if (!connections.data || connections.data.data.length > 0) return null;

  return (
    <Card className={className}>
      <div className="flex flex-wrap items-center gap-3 px-5">
        <PlugIcon className="size-5 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1 text-sm">
          <span className="block font-medium">Nothing is connected yet</span>
          <span className="block text-muted-foreground">
            {user.org_role === 'owner'
              ? 'Connect Google Ads and your Shopify store to see your campaigns and sales here.'
              : 'An owner of your organization can connect Google Ads and your Shopify store.'}
          </span>
        </p>
        <Link
          to={CONNECTIONS_PATH}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs font-medium hover:bg-foreground/5"
        >
          Open Connections
          <ArrowRightIcon className="size-3.5" aria-hidden />
        </Link>
      </div>
    </Card>
  );
}
