import { useEffect, useState } from 'react';
import { MegaphoneIcon, ShoppingBagIcon, type LucideIcon } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import type { Connection, ConnectionProvider } from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { FormError, FormSuccess } from '@/components/FormField';
import { PageHeader } from '@/components/PageHeader';
import { ShopifyConnect, ShopifyDetails } from '@/components/ShopifyConnection';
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
import { CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { VividCard, VividIcon } from '@/components/VividCard';
import {
  useConnections,
  useDisconnectGoogleAds,
  useSyncGoogleAds,
  useSelectGoogleAdsAccount,
  useStartGoogleAds,
} from '@/hooks/queries';
import { errorMessage, formatDate, formatDateTime } from '@/lib/format';

type ConnectionOption = {
  provider: ConnectionProvider;
  name: string;
  description: string;
  icon: LucideIcon;
};

/** The accounts an organization can link. Which ones this server can link comes from the API. */
export const CONNECTION_OPTIONS: ConnectionOption[] = [
  {
    provider: 'google_ads',
    name: 'Google Ads',
    description: 'Link your ad account so campaigns, spend and results can be managed here.',
    icon: MegaphoneIcon,
  },
  {
    provider: 'shopify',
    name: 'Shopify',
    description: 'Link your store so products and orders can inform your advertising.',
    icon: ShoppingBagIcon,
  },
];

/** A distinct, earth-toned accent per provider so the connection cards read as colorful, not uniform. */
const PROVIDER_ACCENT: Record<ConnectionProvider, { gradient: string; icon: string }> = {
  google_ads: {
    gradient: 'bg-gradient-to-r from-primary via-chart-1 to-chart-4',
    icon: 'bg-primary/15 text-primary group-hover:bg-primary/25',
  },
  shopify: {
    gradient: 'bg-gradient-to-r from-chart-2 via-accent to-chart-3',
    icon: 'bg-chart-2/20 text-chart-2 group-hover:bg-chart-2/30',
  },
};

/** What the API reports after the round trip to the provider, as `?<provider>=<outcome>`. */
const OUTCOME_MESSAGES: Record<string, Record<string, { ok: boolean; text: string }>> = {
  google_ads: {
    connected: { ok: true, text: 'Google Ads is connected.' },
    denied: { ok: false, text: 'Google Ads was not connected because access was not granted.' },
    no_accounts: {
      ok: false,
      text: 'That Google sign-in has no Google Ads accounts. Sign in with one that does.',
    },
    failed: { ok: false, text: 'Google Ads could not be connected. Please try again.' },
  },
  shopify: {
    connected: { ok: true, text: 'Shopify is connected. Sync it to bring in your products.' },
    denied: { ok: false, text: 'Shopify was not connected because access was not approved.' },
    failed: { ok: false, text: 'Shopify could not be connected. Please try again.' },
  },
};
const OUTCOME_PARAMS = Object.keys(OUTCOME_MESSAGES);

/** 1234567890 -> 123-456-7890, the way Google Ads shows account ids. */
const formatAccountId = (id: string) =>
  id.length === 10 ? `${id.slice(0, 3)}-${id.slice(3, 6)}-${id.slice(6)}` : id;

/** Shown once, then removed from the address so a reload does not repeat it. */
function useConnectOutcome() {
  const [params, setParams] = useSearchParams();
  const [outcome] = useState(() => {
    for (const name of OUTCOME_PARAMS) {
      const message = OUTCOME_MESSAGES[name]?.[params.get(name) ?? ''];
      if (message) return message;
    }
    return null;
  });
  useEffect(() => {
    if (OUTCOME_PARAMS.some((name) => params.has(name))) {
      const next = new URLSearchParams(params);
      for (const name of OUTCOME_PARAMS) next.delete(name);
      setParams(next, { replace: true });
    }
  }, [params, setParams]);
  return outcome;
}

function GoogleAdsDetails({ connection, isOwner }: { connection: Connection; isOwner: boolean }) {
  const selectAccount = useSelectGoogleAdsAccount();
  const disconnect = useDisconnectGoogleAds();
  const sync = useSyncGoogleAds();
  const [confirming, setConfirming] = useState(false);
  const choices = connection.pending_account_ids;
  /** "My shop (123-456-7890)" when Google gave the account a name. */
  const label = (id: string) => {
    const name = connection.account_options.find((option) => option.id === id)?.name;
    return name ? `${name} (${formatAccountId(id)})` : formatAccountId(id);
  };

  function syncNow() {
    sync.mutate(undefined, {
      onSuccess: ({ count }) =>
        toast.success(`${count} campaign${count === 1 ? '' : 's'} synced from Google Ads`),
      onError: (error) => toast.error(errorMessage(error)),
    });
  }

  function choose(customerId: string) {
    selectAccount.mutate(customerId, {
      onSuccess: () => toast.success(`Using account ${label(customerId)}`),
      onError: (error) => toast.error(errorMessage(error)),
    });
  }

  function confirmDisconnect() {
    disconnect.mutate(undefined, {
      onSuccess: () => toast.success('Google Ads disconnected'),
      onError: (error) => toast.error(errorMessage(error)),
      onSettled: () => setConfirming(false),
    });
  }

  return (
    <div className="w-full space-y-3">
      <p className="text-sm text-muted-foreground">
        {connection.external_account_id
          ? `Account ${label(connection.external_account_id)}`
          : 'No account chosen yet'}{' '}
        · linked {formatDate(connection.connected_at)}
      </p>
      {choices.length > 1 ? (
        <fieldset disabled={!isOwner || selectAccount.isPending} className="space-y-2">
          <legend className="text-sm font-medium">
            {isOwner
              ? 'This sign-in can reach several accounts. Choose the one to use:'
              : 'An owner chooses which account is used:'}
          </legend>
          {choices.map((id) => (
            <label key={id} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="google-ads-account"
                className="size-4 accent-primary"
                checked={connection.external_account_id === id}
                onChange={() => choose(id)}
              />
              {label(id)}
            </label>
          ))}
        </fieldset>
      ) : null}
      <p className="text-sm text-muted-foreground">
        {connection.last_synced_at
          ? `Campaigns last synced ${formatDateTime(connection.last_synced_at)}.`
          : 'Campaigns have not been synced yet.'}{' '}
        <Link to="/app/campaigns" className="font-medium text-foreground underline">
          View campaigns
        </Link>
      </p>
      {connection.status === 'error' ? (
        <FormError message="Google Ads access has expired or was removed. Disconnect, then connect again." />
      ) : null}
      {isOwner ? (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={
              sync.isPending || connection.status === 'error' || !connection.external_account_id
            }
            onClick={syncNow}
          >
            {sync.isPending ? 'Syncing…' : 'Sync now'}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
            Disconnect
          </Button>
        </div>
      ) : null}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect Google Ads?</AlertDialogTitle>
            <AlertDialogDescription>
              AdNest loses access to the account and deletes the stored sign-in and its copy of your
              campaigns. You can connect again at any time.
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
              {disconnect.isPending ? 'Disconnecting…' : 'Disconnect Google Ads'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function ConnectionsPage() {
  const { user } = useCurrentUser();
  const isOwner = user.org_role === 'owner';
  const connections = useConnections();
  const startGoogleAds = useStartGoogleAds();
  const outcome = useConnectOutcome();

  function connectGoogleAds() {
    startGoogleAds.mutate(undefined, {
      // Leaves AdNest for Google's consent screen; Google sends the browser back here.
      onSuccess: ({ url }) => window.location.assign(url),
      onError: (error) => toast.error(errorMessage(error)),
    });
  }

  return (
    <>
      <PageHeader
        title="Connections"
        description="The accounts your organization links to AdNest."
      />
      <div className="grid max-w-2xl gap-4">
        {outcome ? (
          outcome.ok ? (
            <FormSuccess message={outcome.text} />
          ) : (
            <FormError message={outcome.text} />
          )
        ) : null}
        <DataState query={connections} loadingRows={3}>
          {(page) =>
            CONNECTION_OPTIONS.map(({ provider, name, description, icon: Icon }) => {
              const connection = page.data.find((candidate) => candidate.provider === provider);
              const canConnect = isOwner && page.connectable.includes(provider);
              const accent = PROVIDER_ACCENT[provider];
              return (
                <VividCard key={provider} gradientClassName={accent.gradient}>
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle className="flex items-center gap-2">
                        <VividIcon
                          icon={<Icon className="size-5" aria-hidden />}
                          className={accent.icon}
                        />
                        {name}
                      </CardTitle>
                      {connection ? (
                        <Badge
                          variant={connection.status === 'connected' ? 'default' : 'destructive'}
                        >
                          {connection.status === 'connected' ? 'Connected' : 'Needs attention'}
                        </Badge>
                      ) : (
                        <Badge variant="secondary">Not connected</Badge>
                      )}
                    </div>
                    <CardDescription>{description}</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-wrap items-center gap-3">
                    {connection && provider === 'google_ads' ? (
                      <GoogleAdsDetails connection={connection} isOwner={isOwner} />
                    ) : connection ? (
                      <ShopifyDetails connection={connection} isOwner={isOwner} />
                    ) : provider === 'shopify' && canConnect ? (
                      <ShopifyConnect />
                    ) : (
                      <>
                        <Button
                          variant="outline"
                          disabled={!canConnect || startGoogleAds.isPending}
                          aria-label={`Connect ${name}`}
                          onClick={provider === 'google_ads' ? connectGoogleAds : undefined}
                        >
                          Connect
                        </Button>
                        <p className="text-sm text-muted-foreground">
                          {!page.connectable.includes(provider)
                            ? 'Coming soon'
                            : isOwner
                              ? 'You will be sent to Google to grant access.'
                              : 'Only an owner of your organization can connect it.'}
                        </p>
                      </>
                    )}
                  </CardContent>
                </VividCard>
              );
            })
          }
        </DataState>
        <p className="text-sm text-muted-foreground">
          Only owners can connect, change or disconnect accounts. Stored sign-ins are encrypted.
        </p>
      </div>
    </>
  );
}
