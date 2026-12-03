import { useState } from 'react';
import { toast } from 'sonner';
import type {
  ExternalEventSummaryRow,
  InboundEventType,
  OAuthGrant,
  ZapierStatus,
} from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { ArrowsExchangeIcon } from '@/components/icons';
import { DataState } from '@/components/states';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { VividCard } from '@/components/VividCard';
import { useDisconnectZapier, useRevokeZapierGrant, useZapier } from '@/hooks/queries';
import { errorMessage, formatDate, formatDateTime } from '@/lib/format';
import { formatMoney } from '@/lib/money';

/** What each kind of event is called on the card. */
const EVENT_LABELS: Record<InboundEventType, string> = {
  lead: 'Leads',
  sale: 'Sales',
  conversion: 'Conversions',
  revenue: 'Revenue',
  expense: 'Expenses',
  booking: 'Bookings',
  customer: 'Customers',
  inventory: 'Stock updates',
};

/** "5 tied to a campaign · 4 with no attribution", from what was sent and nothing else. */
function attributionWords(row: ExternalEventSummaryRow): string {
  const partly = row.count - row.attributed_to_campaign - row.unattributed;
  const parts = [
    `${row.attributed_to_campaign} tied to a campaign`,
    `${row.unattributed} with no attribution`,
  ];
  if (partly > 0) parts.push(`${partly} with a click ID or UTM tags only`);
  return parts.join(' · ');
}

/** What arrived lately, one line per kind of event and currency. */
function Received({ status }: { status: ZapierStatus }) {
  const { summary } = status;
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">Received in the last {summary.days} days</h3>
      {summary.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing in the last {summary.days} days.</p>
      ) : (
        <ul className="divide-y rounded-xl border text-sm">
          {summary.rows.map((row) => (
            <li
              key={`${row.type}-${row.currency ?? 'none'}`}
              className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-2"
            >
              <span className="font-medium">
                {EVENT_LABELS[row.type]}: {row.count}
                {row.amount_micros !== null && row.currency
                  ? `, ${formatMoney(row.amount_micros, row.currency)}`
                  : ''}
              </span>
              <span className="text-muted-foreground">{attributionWords(row)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-muted-foreground">
        AdNest records where each event came from exactly as it was sent, and never guesses.
      </p>
    </section>
  );
}

/** What is being ended: one connection, or all of them. */
type Ending = { kind: 'one'; grant: OAuthGrant } | { kind: 'all' };

/**
 * The connections Zapier made (one each time an owner pressed Allow), and for owners the
 * buttons that end them, each behind a confirmation.
 */
function Connections({ grants, isOwner }: { grants: OAuthGrant[]; isOwner: boolean }) {
  const revoke = useRevokeZapierGrant();
  const disconnectAll = useDisconnectZapier();
  const [ending, setEnding] = useState<Ending | null>(null);
  const pending = revoke.isPending || disconnectAll.isPending;

  function confirmEnding() {
    if (!ending) return;
    const options = {
      onSuccess: () =>
        toast.success(ending.kind === 'all' ? 'Zapier disconnected' : 'Zapier connection ended'),
      onError: (error: unknown) => toast.error(errorMessage(error)),
      onSettled: () => setEnding(null),
    };
    if (ending.kind === 'all') disconnectAll.mutate(undefined, options);
    else revoke.mutate(ending.grant.id, options);
  }

  if (grants.length === 0) return null;

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">Connections</h3>
      <ul className="divide-y rounded-xl border text-sm">
        {grants.map((grant) => (
          <li key={grant.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
            <div className="min-w-0 space-y-0.5">
              <p className="font-medium">
                {grant.client_name}
                {grant.authorized_by_name ? `, allowed by ${grant.authorized_by_name}` : ''}
              </p>
              <p className="text-muted-foreground">
                Allowed {formatDate(grant.created_at)} ·{' '}
                {grant.last_used_at
                  ? `last used ${formatDateTime(grant.last_used_at)}`
                  : 'not used yet'}
              </p>
            </div>
            {isOwner ? (
              <Button
                variant="reject"
                size="sm"
                aria-label={`Disconnect ${grant.client_name}${
                  grant.authorized_by_name ? `, allowed by ${grant.authorized_by_name}` : ''
                }`}
                disabled={pending}
                onClick={() => setEnding({ kind: 'one', grant })}
              >
                Disconnect
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {isOwner && grants.length > 1 ? (
        <Button
          variant="reject"
          size="sm"
          disabled={pending}
          onClick={() => setEnding({ kind: 'all' })}
        >
          Disconnect all
        </Button>
      ) : null}

      <AlertDialog open={ending !== null} onOpenChange={(open) => (open ? null : setEnding(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {ending?.kind === 'all' ? 'Disconnect Zapier?' : 'End this Zapier connection?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {ending?.kind === 'all'
                ? 'Every Zapier connection stops working at once, so Zapier can no longer send anything to AdNest or read from it.'
                : 'This connection stops working at once. Zaps that use it can no longer send anything to AdNest or read from it.'}{' '}
              What AdNest already received is kept. You can connect again from Zapier at any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="reject"
              disabled={pending}
              onClick={(event) => {
                // Keep the dialog open until the request settles.
                event.preventDefault();
                confirmEnding();
              }}
            >
              {pending
                ? 'Disconnecting…'
                : ending?.kind === 'all'
                  ? 'Disconnect all'
                  : 'Disconnect'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function Setup() {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">How to connect</h3>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
        <li>In Zapier, add an AdNest step to a Zap.</li>
        <li>Choose “Connect a new account”.</li>
        <li>Sign in to AdNest and press Allow.</li>
      </ol>
      <p className="text-sm text-muted-foreground">
        AdNest never shares a password or key with Zapier. Zapier can only send events to AdNest and
        read what happened; it can never approve or change campaigns.
      </p>
      <p className="text-sm text-muted-foreground">
        The AdNest app in Zapier is private for now: you need an invitation from AdNest to add it.
      </p>
    </section>
  );
}

/**
 * Zapier on the Connections page: whether it is connected, when an event last arrived, what
 * other tools sent lately, each connection and (for owners) ending them. Connecting itself
 * starts in Zapier, which sends the owner to AdNest to sign in and allow it. Zapier brings
 * business events in and reads what happened; it never applies or approves anything.
 */
export function ZapierCard() {
  const { user } = useCurrentUser();
  const isOwner = user.org_role === 'owner';
  const status = useZapier();
  return (
    <VividCard gradientClassName="bg-gradient-to-r from-chart-3 via-primary to-chart-5">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-3 text-lg">
            <ArrowsExchangeIcon className="size-6" />
            Zapier
          </CardTitle>
          {status.data ? (
            <Badge variant={status.data.connected ? 'success' : 'secondary'}>
              {status.data.connected ? 'Connected' : 'Not connected'}
            </Badge>
          ) : null}
        </div>
      </CardHeader>
      <CardContent>
        <DataState query={status} loadingRows={3}>
          {(data) => (
            <div className="flex flex-col gap-5">
              <p className="text-sm font-medium">
                {data.last_event_at
                  ? `Last event received ${formatDateTime(data.last_event_at)}.`
                  : 'No events yet.'}
              </p>
              {data.oauth_available ? null : (
                <p className="text-sm text-muted-foreground">
                  Connecting from Zapier is not switched on for this server yet.
                </p>
              )}
              <Connections grants={data.grants} isOwner={isOwner} />
              <Received status={data} />
              <Setup />
              {isOwner ? null : (
                <p className="text-sm text-muted-foreground">
                  Only an owner of your organization can connect or disconnect Zapier.
                </p>
              )}
            </div>
          )}
        </DataState>
      </CardContent>
    </VividCard>
  );
}
