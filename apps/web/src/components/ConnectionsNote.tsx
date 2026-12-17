import { Link } from 'react-router';
import { useCurrentUser } from '@/auth/AuthContext';
import { BrandTile } from '@/components/BrandLogos';
import { ArrowRightIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useConnections } from '@/hooks/queries';
import { CONNECTIONS_PATH } from '@/pages/settings/sections';

/**
 * On the Overview's Summary: without Google Ads there is no spend or campaign to show, so the
 * one way forward is shown here (Connections lives in Settings). Renders nothing once Google
 * Ads is linked. A connection that stops working is in the Pulse, whose link goes to the same
 * place.
 */
export function ConnectionsNote({ className }: { className?: string }) {
  const { user } = useCurrentUser();
  const connections = useConnections();
  if (!connections.data || connections.data.data.some((c) => c.provider === 'google_ads')) {
    return null;
  }
  const isOwner = user.org_role === 'owner';

  return (
    <Card className={className}>
      <div className="flex flex-wrap items-center gap-4 px-5">
        <BrandTile brand="google_ads" className="size-10" />
        <p className="min-w-0 flex-1 text-sm">
          <span className="block font-heading text-lg font-semibold">
            Google Ads is not connected yet
          </span>
          <span className="block text-muted-foreground">
            {isOwner
              ? 'Connect it to see your campaigns, what they spend and what they bring in.'
              : 'An owner of your organization can connect Google Ads.'}
          </span>
        </p>
        {isOwner ? (
          <Button asChild>
            <Link to={CONNECTIONS_PATH}>
              Connect Google Ads
              <ArrowRightIcon className="size-3.5" aria-hidden />
            </Link>
          </Button>
        ) : null}
      </div>
    </Card>
  );
}
