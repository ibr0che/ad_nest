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
import {
  useDisconnectMeta,
  useMetaAccounts,
  useMetaStatus,
  useReadMetaCampaigns,
  useSelectMetaAccount,
} from '@/hooks/queries';
import { errorMessage, formatDate, formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * A connected Meta sign-in: the chosen ad account, when campaigns were last read, the token's
 * expiry and what Meta last refused; owners choose the account, read now or disconnect.
 */
export function MetaDetails({ connection, isOwner }: { connection: Connection; isOwner: boolean }) {
  const status = useMetaStatus();
  const [choosing, setChoosing] = useState(false);
  const accounts = useMetaAccounts(isOwner && choosing);
  const selectAccount = useSelectMetaAccount();
  const read = useReadMetaCampaigns();
  const disconnect = useDisconnectMeta();
  const [confirming, setConfirming] = useState(false);

  const meta = status.data;
  const accountName = connection.account_name ?? meta?.account_name;
  const chosen = connection.external_account_id;
  const needsAccount = !chosen;
  const signInFailed = connection.status === 'error' || meta?.token_expired === true;

  function choose(id: string, name: string | null) {
    selectAccount.mutate(id, {
      onSuccess: () => {
        toast.success(`Using ad account ${name ?? id}`);
        setChoosing(false);
      },
      onError: (error) => toast.error(errorMessage(error)),
    });
  }

  function readNow() {
    read.mutate(undefined, {
      onSuccess: ({ data }) =>
        toast.success(`${data.length} campaign${data.length === 1 ? '' : 's'} read from Meta`),
      onError: (error) => toast.error(errorMessage(error)),
    });
  }

  function confirmDisconnect() {
    disconnect.mutate(undefined, {
      onSuccess: () => toast.success('Meta disconnected'),
      onError: (error) => toast.error(errorMessage(error)),
      onSettled: () => setConfirming(false),
    });
  }

  return (
    <div className="flex w-full flex-1 flex-col gap-4">
      <div className="space-y-1">
        <p className="text-sm font-medium">
          {chosen
            ? `Ad account ${accountName ? `${accountName} (${chosen})` : chosen}`
            : 'No ad account chosen yet'}{' '}
          · linked {formatDate(connection.connected_at)}
        </p>
        <p className="text-sm text-muted-foreground">
          {connection.last_synced_at
            ? `Campaigns last read from Meta ${formatDateTime(connection.last_synced_at)}.`
            : 'Campaigns have not been read from Meta yet.'}
        </p>
        {meta?.token_expires_at && !meta.token_expired ? (
          <p className="text-sm text-muted-foreground">
            The Meta sign-in lasts until {formatDate(meta.token_expires_at)}; connect again before
            then.
          </p>
        ) : null}
        <p className="text-sm text-muted-foreground">AdNest does not change anything in Meta.</p>
      </div>

      {signInFailed ? (
        <FormError message="The Meta sign-in has expired or was withdrawn. Disconnect, then connect Meta again." />
      ) : meta?.last_error ? (
        <FormError message={`Meta refused the last request: ${meta.last_error}`} />
      ) : null}

      {needsAccount && !isOwner ? (
        <p className="text-sm text-muted-foreground">An owner chooses which ad account is used.</p>
      ) : null}

      {isOwner && (choosing || needsAccount) && !signInFailed ? (
        <fieldset disabled={selectAccount.isPending} className="space-y-2">
          <legend className="mb-2 text-sm font-medium">Choose the ad account AdNest reads:</legend>
          {!choosing ? (
            <Button size="sm" variant="outline" onClick={() => setChoosing(true)}>
              Show my ad accounts
            </Button>
          ) : accounts.isPending ? (
            <p className="text-sm text-muted-foreground">Asking Meta for your ad accounts…</p>
          ) : accounts.isError ? (
            <FormError message={errorMessage(accounts.error)} />
          ) : (
            accounts.data.data.map((account) => (
              <label
                key={account.id}
                className={cn(
                  'flex items-center gap-3 rounded-xl border px-3 py-2 text-sm transition-colors',
                  account.selected ? 'border-primary/60 bg-primary/5' : 'bg-background',
                  account.usable ? 'cursor-pointer hover:border-primary/50' : 'opacity-60',
                )}
              >
                <input
                  type="radio"
                  name="meta-ad-account"
                  className="size-4 accent-primary"
                  checked={account.selected}
                  disabled={!account.usable}
                  onChange={() => choose(account.id, account.name)}
                />
                <span className="flex-1">
                  {account.name ? `${account.name} (${account.id})` : account.id}
                  {account.currency ? ` · ${account.currency}` : ''}
                </span>
                {!account.usable ? (
                  <span className="text-xs text-muted-foreground">{account.status_label}</span>
                ) : null}
              </label>
            ))
          )}
        </fieldset>
      ) : null}

      {isOwner ? (
        <div className="mt-auto flex flex-wrap gap-2">
          <SyncButton
            syncing={read.isPending}
            disabled={read.isPending || signInFailed || needsAccount}
            onClick={readNow}
          />
          {!needsAccount &&
          !choosing &&
          !signInFailed &&
          connection.pending_account_ids.length > 1 ? (
            <Button variant="outline" size="sm" onClick={() => setChoosing(true)}>
              Change ad account
            </Button>
          ) : null}
          <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
            Disconnect
          </Button>
        </div>
      ) : null}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect Meta?</AlertDialogTitle>
            <AlertDialogDescription>
              AdNest withdraws its access at Meta and deletes the stored sign-in. You can connect
              again at any time.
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
              {disconnect.isPending ? 'Disconnecting…' : 'Disconnect Meta'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
