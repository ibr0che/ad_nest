import { useState } from 'react';
import { toast } from 'sonner';
import type { Connection } from '@adnest/shared';
import { SyncButton } from '@/components/ConnectionParts';
import { FormError } from '@/components/FormField';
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
import { Button } from '@/components/ui/button';
import { useDisconnectStripe, useStartStripe, useSyncStripe } from '@/hooks/queries';
import { errorMessage, formatDate, formatDateTime } from '@/lib/format';

/** Sends the owner to Stripe to allow AdNest; also used to connect again. */
export function StripeConnectButton({
  label,
  disabled = false,
  size,
}: {
  label: string;
  disabled?: boolean;
  size?: 'sm';
}) {
  const start = useStartStripe();
  return (
    <Button
      size={size}
      disabled={disabled || start.isPending}
      onClick={() =>
        start.mutate(undefined, {
          // Leaves AdNest for Stripe's own page; Stripe sends the browser back here.
          onSuccess: ({ url }) => window.location.assign(url),
          onError: (error) => toast.error(errorMessage(error)),
        })
      }
    >
      {label}
    </Button>
  );
}

/** A connected Stripe account: when it last synced, and (for owners) sync and disconnect. */
export function StripeDetails({
  connection,
  isOwner,
}: {
  connection: Connection;
  isOwner: boolean;
}) {
  const sync = useSyncStripe();
  const disconnect = useDisconnectStripe();
  const [confirming, setConfirming] = useState(false);
  const failed = connection.status === 'error';

  function syncNow() {
    sync.mutate(undefined, {
      onSuccess: ({ count }) =>
        toast.success(
          count === 0
            ? 'Stripe synced. There are no payments to copy yet.'
            : `${count} transaction${count === 1 ? '' : 's'} synced from Stripe`,
        ),
      onError: (error) => toast.error(errorMessage(error)),
    });
  }

  function confirmDisconnect() {
    disconnect.mutate(undefined, {
      onSuccess: () => toast.success('Stripe disconnected'),
      onError: (error) => toast.error(errorMessage(error)),
      onSettled: () => setConfirming(false),
    });
  }

  return (
    <div className="flex w-full flex-1 flex-col gap-4">
      <div className="space-y-1">
        <p className="text-sm font-medium">
          {connection.external_account_id ?? 'Account'} · linked{' '}
          {formatDate(connection.connected_at)}
        </p>
        <p className="text-sm text-muted-foreground">
          {connection.last_synced_at
            ? `Payments last synced ${formatDateTime(connection.last_synced_at)}.`
            : 'Payments have not been synced yet.'}
        </p>
      </div>
      {failed ? (
        <FormError
          message={`AdNest can no longer read this Stripe account: its access has expired or was removed in Stripe. ${isOwner ? 'Connect Stripe again' : 'An owner needs to connect Stripe again'} to keep the figures up to date.`}
        />
      ) : null}
      {isOwner ? (
        <div className="mt-auto flex flex-wrap gap-2">
          {failed ? (
            <StripeConnectButton label="Connect Stripe again" size="sm" />
          ) : (
            <SyncButton
              label="Sync Stripe data"
              syncing={sync.isPending}
              disabled={sync.isPending}
              onClick={syncNow}
            />
          )}
          <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
            Disconnect
          </Button>
        </div>
      ) : null}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect Stripe?</AlertDialogTitle>
            <AlertDialogDescription>
              AdNest deletes its access to the account and its copy of your payments and
              subscriptions. Nothing changes in Stripe. If AdNest is still listed among the
              installed apps in your Stripe Dashboard, you can uninstall it there.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={disconnect.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={disconnect.isPending}
              onClick={(event) => {
                // Keep the dialog open until the request settles.
                event.preventDefault();
                confirmDisconnect();
              }}
            >
              {disconnect.isPending ? 'Disconnecting…' : 'Disconnect Stripe'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
