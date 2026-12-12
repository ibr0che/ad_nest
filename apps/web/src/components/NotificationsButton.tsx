import { BellIcon } from '@/components/icons';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useApprovals } from '@/hooks/queries';
import { describeApproval } from '@/lib/approvals';

/** The same request the Overview page makes, so the two share one answer. */
const NEWEST_WAITING = { state: 'pending', limit: 5, offset: 0 } as const;

/**
 * The bell in the navigation: the changes waiting for a decision, which is the one thing in
 * a workspace that waits on a person. Shows how many, and the newest few.
 */
export function NotificationsButton() {
  const waiting = useApprovals(NEWEST_WAITING);
  const total = waiting.data?.total ?? 0;
  const requests = waiting.data?.data ?? [];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={total > 0 ? `Notifications: ${total} waiting` : 'Notifications'}
        >
          <BellIcon className="size-6" aria-hidden />
          {total > 0 ? (
            <span
              aria-hidden
              className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive-solid px-1 text-[11px] leading-none font-semibold text-on-solid tabular-nums"
            >
              {total > 99 ? '99+' : total}
            </span>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="bottom" className="w-72 max-w-[calc(100vw-1rem)]">
        <DropdownMenuLabel>Notifications</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {requests.length === 0 ? (
          <p className="px-2 py-3 text-sm text-muted-foreground">
            {waiting.isError ? 'Could not load notifications.' : 'Nothing is waiting for you.'}
          </p>
        ) : (
          requests.map((request) => (
            <DropdownMenuItem key={request.id} asChild>
              <Link to="/app/campaigns?view=waiting" className="flex flex-col items-start gap-0.5">
                <span className="text-sm font-medium">{describeApproval(request)}</span>
                <span className="max-w-full truncate text-xs text-muted-foreground">
                  {request.campaign_name} · waiting for a decision
                </span>
              </Link>
            </DropdownMenuItem>
          ))
        )}
        {total > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link to="/app/campaigns?view=waiting" className="font-medium">
                {total > requests.length ? `See all ${total} on Campaigns` : 'Review on Campaigns'}
              </Link>
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
