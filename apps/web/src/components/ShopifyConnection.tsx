import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import type { Connection } from '@adnest/shared';
import { SyncButton, SyncedPageLink } from '@/components/ConnectionParts';
import { FormError, FormField } from '@/components/FormField';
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
import { useDisconnectShopify, useStartShopify, useSyncShopify } from '@/hooks/queries';
import { shopifyStoreSchema, type ShopifyStoreValues } from '@/lib/formSchemas';
import { errorMessage, formatDate, formatDateTime } from '@/lib/format';

const STORE_PATTERN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i;

/** Asks an owner which store to connect, then sends them to that store to approve it. */
export function ShopifyConnect() {
  const start = useStartShopify();
  const [formError, setFormError] = useState<string | null>(null);
  // When the app is installed from the Shopify side, Shopify opens this page with the
  // store in the address. Nothing is connected until the owner clicks Connect here.
  const [params] = useSearchParams();
  const shopParam = params.get('shop') ?? '';
  const shopFromShopify = STORE_PATTERN.test(shopParam) ? shopParam : null;
  const form = useForm<ShopifyStoreValues>({
    resolver: zodResolver(shopifyStoreSchema),
    defaultValues: { shop: shopFromShopify ?? '' },
  });

  const onSubmit = form.handleSubmit(async ({ shop }) => {
    setFormError(null);
    try {
      const { url } = await start.mutateAsync(shop);
      // Leaves AdNest for the store's own approval screen; Shopify sends the browser back.
      window.location.assign(url);
    } catch (error) {
      setFormError(errorMessage(error));
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="w-full space-y-3">
      {/* The button sits beside the address; on a phone it drops below it. Its top margin
          is the label's height, so it lines up with the input whether or not an error shows. */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1">
          <FormField
            label="Store address"
            placeholder="my-store.myshopify.com"
            autoComplete="off"
            error={form.formState.errors.shop?.message}
            {...form.register('shop')}
          />
        </div>
        <Button
          type="submit"
          variant="outline"
          className="shrink-0 sm:mt-5.5"
          disabled={form.formState.isSubmitting}
          aria-label="Connect Shopify"
        >
          Connect
        </Button>
      </div>
      {shopFromShopify ? (
        <p className="text-sm font-medium">
          AdNest is installed on {shopFromShopify}. Click Connect to finish linking it.
        </p>
      ) : null}
      <FormError message={formError} />
      <p className="text-sm text-muted-foreground">
        You will be sent to your store to approve read-only access to products and orders.
      </p>
    </form>
  );
}

/** A connected store: when it last synced, and (for owners) sync and disconnect. */
export function ShopifyDetails({
  connection,
  isOwner,
}: {
  connection: Connection;
  isOwner: boolean;
}) {
  const sync = useSyncShopify();
  const disconnect = useDisconnectShopify();
  const [confirming, setConfirming] = useState(false);

  function syncNow() {
    sync.mutate(undefined, {
      onSuccess: ({ count }) =>
        toast.success(`${count} product${count === 1 ? '' : 's'} synced from Shopify`),
      onError: (error) => toast.error(errorMessage(error)),
    });
  }

  function confirmDisconnect() {
    disconnect.mutate(undefined, {
      onSuccess: () => toast.success('Shopify disconnected'),
      onError: (error) => toast.error(errorMessage(error)),
      onSettled: () => setConfirming(false),
    });
  }

  return (
    <div className="flex w-full flex-1 flex-col gap-4">
      <div className="space-y-1">
        <p className="text-sm font-medium">
          {connection.external_account_id ?? 'Store'} · linked {formatDate(connection.connected_at)}
        </p>
        <p className="text-sm text-muted-foreground">
          {connection.last_synced_at
            ? `Products last synced ${formatDateTime(connection.last_synced_at)}.`
            : 'Products have not been synced yet.'}
        </p>
      </div>
      <SyncedPageLink to="/app/campaigns?view=products">View products</SyncedPageLink>
      {connection.status === 'error' ? (
        <FormError message="Shopify access has expired or was removed. Disconnect, then connect the store again." />
      ) : null}
      {isOwner ? (
        <div className="mt-auto flex flex-wrap gap-2">
          <SyncButton
            syncing={sync.isPending}
            disabled={sync.isPending || connection.status === 'error'}
            onClick={syncNow}
          />
          <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
            Disconnect
          </Button>
        </div>
      ) : null}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect Shopify?</AlertDialogTitle>
            <AlertDialogDescription>
              AdNest deletes its access to the store and its copy of your products. To remove the
              app from the store itself, uninstall it in your Shopify admin.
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
              {disconnect.isPending ? 'Disconnecting…' : 'Disconnect Shopify'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
