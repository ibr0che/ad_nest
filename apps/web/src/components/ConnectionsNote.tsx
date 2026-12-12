import { Link } from 'react-router';
import { useCurrentUser } from '@/auth/AuthContext';
import { BrandTile } from '@/components/BrandLogos';
import { ArrowRightIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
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
      <div className="flex flex-wrap items-center gap-4 px-5">
        <span className="flex gap-2">
          <BrandTile brand="google_ads" className="size-10" />
          <BrandTile brand="shopify" className="size-10" />
        </span>
        <p className="min-w-0 flex-1 text-sm">
          <span className="block font-heading text-lg font-semibold">Nothing is connected yet</span>
          <span className="block text-muted-foreground">
            {user.org_role === 'owner'
              ? 'Connect Google Ads and your Shopify store to see your campaigns and sales here.'
              : 'An owner of your organization can connect Google Ads and your Shopify store.'}
          </span>
        </p>
        <Button asChild variant="outline" size="sm">
          <Link to={CONNECTIONS_PATH}>
            Open Connections
            <ArrowRightIcon className="size-3.5" aria-hidden />
          </Link>
        </Button>
      </div>
    </Card>
  );
}
