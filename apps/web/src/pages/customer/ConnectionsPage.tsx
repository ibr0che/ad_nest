import { useEffect, useRef, useState } from 'react';
import { AccountLimitNotice } from '@/components/AccountLimitNotice';
import { MegaphoneIcon, PlugIcon, ShoppingBagIcon } from '@/components/icons';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import type { Connection, ConnectionProvider, SyncRun } from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { GoogleSignInButton, ProviderLogo } from '@/components/BrandLogos';
import { Benefits, SyncButton, SyncedPageLink } from '@/components/ConnectionParts';
import { FormError, FormSuccess } from '@/components/FormField';
import { Metric } from '@/components/Metric';
import { PageHeader } from '@/components/PageHeader';
import { MetaDetails } from '@/components/MetaConnection';
import { ShopifyConnect, ShopifyDetails } from '@/components/ShopifyConnection';
import { StripeConnectButton, StripeDetails } from '@/components/StripeConnection';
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
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ZapierCard } from '@/components/ZapierCard';
import {
  useConnections,
  useFinishConnection,
  useDisconnectGoogleAds,
  useSyncGoogleAds,
  useSelectGoogleAdsAccount,
  useStartGoogleAds,
  useStartTikTok,
  useDisconnectTikTok,
  useStartMeta,
  useEntitlements,
} from '@/hooks/queries';
import { errorMessage, formatDate, formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

type ConnectionOption = {
  provider: ConnectionProvider;
  name: string;
  /** What connecting brings, listed on the card until it is connected. */
  benefits: string[];
  /** What the button that starts connecting is called, for screen readers and tests. */
  connectLabel: string;
};

/** The accounts an organization can link. Which ones this server can link comes from the API. */
export const CONNECTION_OPTIONS: ConnectionOption[] = [
  {
    provider: 'google_ads',
    name: 'Google Ads',
    benefits: [
      'Your campaigns, spend, clicks and conversions in one place',
      'AI suggestions for budgets and keywords, each waiting for your approval',
      'Changes you approve are applied in Google Ads for you',
    ],
    // Starts with the words on Google's button, so the name matches what is on screen.
    connectLabel: 'Sign in with Google to connect Google Ads',
  },
  {
    provider: 'shopify',
    name: 'Shopify',
    benefits: [
      'Your products, prices, stock and costs on the Campaigns page',
      'Your recent orders, so AdNest can compare sales with ad spend',
      'The AI assistant is shown your products when it answers',
      'Read-only: AdNest never changes anything in your store',
    ],
    connectLabel: 'Connect Shopify',
  },
  {
    provider: 'tiktok_ads',
    name: 'TikTok ads',
    benefits: [
      'Link your TikTok ad accounts to AdNest',
      'Nothing is read from or changed in TikTok yet: this only keeps your approval ready',
    ],
    connectLabel: 'Connect TikTok',
  },
  {
    provider: 'meta_ads',
    name: 'Meta Ads',
    benefits: [
      'Your Facebook and Instagram ad campaigns and their results, read from Meta',
      'Read-only for now: AdNest does not change anything in Meta',
    ],
    connectLabel: 'Connect Meta Ads',
  },
  {
    provider: 'stripe',
    name: 'Stripe',
    benefits: [
      'Your revenue, refunds, fees and subscriptions on the Overview, next to your ad spend',
      'No customer names, email addresses or card details are copied',
      'Read-only: AdNest never changes anything in Stripe',
    ],
    connectLabel: 'Connect Stripe',
  },
];

/** Shown only where the server can link it, or it is already linked: it is not built out yet. */
const OPTIONAL_PROVIDERS: ConnectionProvider[] = ['tiktok_ads', 'meta_ads', 'stripe'];

/** Where an owner is sent to grant access. */
const PROVIDER_SITE: Record<ConnectionProvider, string> = {
  google_ads: 'Google',
  shopify: 'Shopify',
  tiktok_ads: 'TikTok',
  meta_ads: 'Meta',
  stripe: 'Stripe',
};

/** When a connection last brought its data in, for the tiles at the top of the page. */
const lastSynced = (connection: Connection | undefined) =>
  !connection
    ? 'Not linked'
    : connection.last_synced_at
      ? formatDateTime(connection.last_synced_at)
      : 'Not yet';

/**
 * The latest sync, when there is something to say about it: it is running, or it failed
 * (with the reason, written by the API for the customer). A sync that worked shows as
 * "last synced" in the card already.
 */
function LatestSync({ run }: { run: SyncRun | undefined }) {
  if (!run) return null;
  if (run.status === 'running') {
    return <p className="text-sm text-muted-foreground">Syncing now…</p>;
  }
  if (run.status === 'failed') {
    return (
      <FormError
        message={`${run.automatic ? 'The automatic sync' : 'The sync'} on ${formatDateTime(run.started_at)} did not finish. ${run.error ?? ''}`.trim()}
      />
    );
  }
  return null;
}

/**
 * What the API reports after the round trip to the provider, when the ticket its redirect
 * left (`?finish=<ticket>`) is finished here, signed in. A callback on a server that cannot
 * connect that provider answers `?<provider>=failed` straight away.
 */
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
  tiktok: {
    connected: { ok: true, text: 'TikTok is connected.' },
    denied: { ok: false, text: 'TikTok was not connected because access was not approved.' },
    no_accounts: {
      ok: false,
      text: 'That TikTok sign-in has no ad accounts. Approve with one that does.',
    },
    failed: { ok: false, text: 'TikTok could not be connected. Please try again.' },
  },
  meta: {
    connected: { ok: true, text: 'Meta is connected.' },
    choose_account: {
      ok: true,
      text: 'Meta is connected. Choose the ad account AdNest should read.',
    },
    denied: { ok: false, text: 'Meta was not connected because access was not approved.' },
    missing_permissions: {
      ok: false,
      text: 'Meta was not connected because AdNest was not allowed to read your ads. Connect again and allow it.',
    },
    no_accounts: {
      ok: false,
      text: 'That Meta sign-in has no ad accounts. Sign in with one that does.',
    },
    failed: { ok: false, text: 'Meta could not be connected. Please try again.' },
  },
  stripe: {
    connected: { ok: true, text: 'Stripe is connected. Sync it to bring in your payments.' },
    denied: { ok: false, text: 'Stripe was not connected because access was not approved.' },
    failed: { ok: false, text: 'Stripe could not be connected. Please try again.' },
  },
};
const OUTCOME_PARAMS = Object.keys(OUTCOME_MESSAGES);

/** 1234567890 -> 123-456-7890, the way Google Ads shows account ids. */
const formatAccountId = (id: string) =>
  id.length === 10 ? `${id.slice(0, 3)}-${id.slice(3, 6)}-${id.slice(6)}` : id;

const FINISH_PARAM = 'finish';
const ADDRESS_PARAMS = [...OUTCOME_PARAMS, FINISH_PARAM];

/**
 * Shown once, then removed from the address so a reload does not repeat it. A `finish`
 * ticket is sent to the API first: the provider's redirect connects nothing by itself, only
 * the signed-in person who started the connection can finish it.
 */
function useConnectOutcome() {
  const [params, setParams] = useSearchParams();
  const [ticket] = useState(() => params.get(FINISH_PARAM));
  const [outcome, setOutcome] = useState(() => {
    for (const name of OUTCOME_PARAMS) {
      const message = OUTCOME_MESSAGES[name]?.[params.get(name) ?? ''];
      if (message) return message;
    }
    return null;
  });
  const [finishing, setFinishing] = useState(ticket !== null);
  const { mutateAsync: finish } = useFinishConnection();
  const sent = useRef(false);
  useEffect(() => {
    if (!ticket || sent.current) return;
    // A ticket works once: never send it twice, even when effects run twice.
    sent.current = true;
    finish(ticket)
      .then((result) =>
        setOutcome(
          OUTCOME_MESSAGES[result.provider]?.[result.outcome] ?? {
            ok: false,
            text: 'The connection could not be finished. Please try again.',
          },
        ),
      )
      .catch((error: unknown) => setOutcome({ ok: false, text: errorMessage(error) }))
      .finally(() => setFinishing(false));
  }, [ticket, finish]);
  useEffect(() => {
    if (ADDRESS_PARAMS.some((name) => params.has(name))) {
      const next = new URLSearchParams(params);
      for (const name of ADDRESS_PARAMS) next.delete(name);
      setParams(next, { replace: true });
    }
  }, [params, setParams]);
  return { outcome, finishing };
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
    <div className="flex w-full flex-1 flex-col gap-4">
      <div className="space-y-1">
        <p className="text-sm font-medium">
          {connection.external_account_id
            ? `Account ${label(connection.external_account_id)}`
            : 'No account chosen yet'}{' '}
          · linked {formatDate(connection.connected_at)}
        </p>
        <p className="text-sm text-muted-foreground">
          {connection.last_synced_at
            ? `Campaigns last synced ${formatDateTime(connection.last_synced_at)}.`
            : 'Campaigns have not been synced yet.'}
        </p>
      </div>
      {choices.length > 1 ? (
        <fieldset disabled={!isOwner || selectAccount.isPending} className="space-y-2">
          <legend className="mb-2 text-sm font-medium">
            {isOwner
              ? 'This sign-in can reach several accounts. Choose the one to use:'
              : 'An owner chooses which account is used:'}
          </legend>
          {choices.map((id) => {
            const chosen = connection.external_account_id === id;
            return (
              <label
                key={id}
                className={cn(
                  'flex items-center gap-3 rounded-xl border px-3 py-2 text-sm transition-colors',
                  chosen ? 'border-brand bg-accent' : 'bg-card',
                  isOwner ? 'cursor-pointer hover:border-primary/50' : 'opacity-80',
                )}
              >
                <input
                  type="radio"
                  name="google-ads-account"
                  className="size-4 accent-primary"
                  checked={chosen}
                  onChange={() => choose(id)}
                />
                {label(id)}
              </label>
            );
          })}
        </fieldset>
      ) : null}
      <SyncedPageLink to="/app/campaigns">View campaigns</SyncedPageLink>
      {connection.status === 'error' ? (
        <FormError message="Google Ads access has expired or was removed. Disconnect, then connect again." />
      ) : null}
      {isOwner ? (
        <div className="mt-auto flex flex-wrap gap-2">
          <SyncButton
            syncing={sync.isPending}
            disabled={
              sync.isPending || connection.status === 'error' || !connection.external_account_id
            }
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

/** A linked TikTok grant: which ad accounts it reaches, and unlinking it. */
function TikTokDetails({ connection, isOwner }: { connection: Connection; isOwner: boolean }) {
  const disconnect = useDisconnectTikTok();
  const [confirming, setConfirming] = useState(false);
  const accounts = connection.pending_account_ids;

  function confirmDisconnect() {
    disconnect.mutate(undefined, {
      onSuccess: () => toast.success('TikTok disconnected'),
      onError: (error) => toast.error(errorMessage(error)),
      onSettled: () => setConfirming(false),
    });
  }

  return (
    <div className="flex w-full flex-1 flex-col gap-4">
      <div className="space-y-1">
        <p className="text-sm font-medium">
          {accounts.length === 1 ? `Ad account ${accounts[0]}` : `${accounts.length} ad accounts`} ·
          linked {formatDate(connection.connected_at)}
        </p>
        <p className="text-sm text-muted-foreground">
          AdNest does not read or change anything in TikTok yet.
        </p>
      </div>
      {isOwner ? (
        <div className="mt-auto flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
            Disconnect
          </Button>
        </div>
      ) : null}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect TikTok?</AlertDialogTitle>
            <AlertDialogDescription>
              AdNest withdraws its access at TikTok and deletes the stored sign-in. You can connect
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
              {disconnect.isPending ? 'Disconnecting…' : 'Disconnect TikTok'}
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
  const startTikTok = useStartTikTok();
  const startMeta = useStartMeta();
  const plan = useEntitlements();
  // Checked before a connection starts, so nothing is half connected. The API checks again.
  const atLimit = (provider: ConnectionProvider) => {
    // No plan limit counts the other connections.
    if (!plan.data || (provider !== 'google_ads' && provider !== 'shopify')) return false;
    const key = provider === 'google_ads' ? 'maxGoogleAdsAccounts' : 'maxShopifyStores';
    const limit = plan.data.limits[key] ?? null;
    return limit !== null && (plan.data.usage[key] ?? 0) >= limit;
  };
  const { outcome, finishing } = useConnectOutcome();

  function connectGoogleAds() {
    startGoogleAds.mutate(undefined, {
      // Leaves AdNest for Google's consent screen; Google sends the browser back here.
      onSuccess: ({ url }) => window.location.assign(url),
      onError: (error) => toast.error(errorMessage(error)),
    });
  }

  function connectTikTok() {
    startTikTok.mutate(undefined, {
      // Leaves AdNest for TikTok's authorization page; TikTok sends the browser back here.
      onSuccess: ({ url }) => window.location.assign(url),
      onError: (error) => toast.error(errorMessage(error)),
    });
  }

  function connectMeta() {
    startMeta.mutate(undefined, {
      // Leaves AdNest for Meta's login dialog; Meta sends the browser back here.
      onSuccess: ({ url }) => window.location.assign(url),
      onError: (error) => toast.error(errorMessage(error)),
    });
  }

  return (
    <>
      <PageHeader title="Connections" />
      <div className="space-y-6">
        {finishing ? (
          <p className="text-sm text-muted-foreground" role="status">
            Finishing the connection…
          </p>
        ) : null}
        {outcome ? (
          outcome.ok ? (
            <FormSuccess message={outcome.text} />
          ) : (
            <FormError message={outcome.text} />
          )
        ) : null}
        <DataState query={connections} loadingRows={3}>
          {(page) => {
            const find = (provider: ConnectionProvider) =>
              page.data.find((candidate) => candidate.provider === provider);
            // shortcut: Stripe's card is hidden until its connection works end to end; remove this line to show it again.
            const options = CONNECTION_OPTIONS.filter(
              ({ provider }) =>
                provider !== 'stripe' &&
                (!OPTIONAL_PROVIDERS.includes(provider) ||
                  page.connectable.includes(provider) ||
                  find(provider)),
            );
            return (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Metric
                    title="Linked accounts"
                    icon={<PlugIcon />}
                    value={page.data.length}
                    format={(n) => `${Math.round(n)}/${options.length}`}
                    caption="Google Ads and Shopify"
                  />
                  <Metric
                    title="Campaigns synced"
                    icon={<MegaphoneIcon />}
                    display={<span className="text-xl">{lastSynced(find('google_ads'))}</span>}
                    caption="from Google Ads"
                  />
                  <Metric
                    title="Products synced"
                    icon={<ShoppingBagIcon />}
                    display={<span className="text-xl">{lastSynced(find('shopify'))}</span>}
                    caption="from Shopify"
                  />
                </div>

                <div className="grid gap-4 lg:grid-cols-2">
                  {options.map(({ provider, name, benefits, connectLabel }) => {
                    const connection = find(provider);
                    const canConnect = isOwner && page.connectable.includes(provider);
                    return (
                      <Card key={provider} className="h-full">
                        <CardHeader>
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <CardTitle className="flex items-center gap-3 text-lg">
                              <ProviderLogo provider={provider} />
                              {name}
                            </CardTitle>
                            {connection ? (
                              <Badge
                                variant={
                                  connection.status === 'connected' ? 'success' : 'destructive'
                                }
                              >
                                {connection.status === 'connected'
                                  ? 'Connected'
                                  : 'Needs attention'}
                              </Badge>
                            ) : (
                              <Badge variant="secondary">Not connected</Badge>
                            )}
                          </div>
                        </CardHeader>
                        <CardContent className="flex flex-1 flex-col gap-4">
                          {connection ? (
                            <LatestSync
                              run={page.latest_runs.find(
                                (run) => run.connection_id === connection.id,
                              )}
                            />
                          ) : null}
                          {connection && provider === 'google_ads' ? (
                            <GoogleAdsDetails connection={connection} isOwner={isOwner} />
                          ) : connection && provider === 'tiktok_ads' ? (
                            <TikTokDetails connection={connection} isOwner={isOwner} />
                          ) : connection && provider === 'meta_ads' ? (
                            <MetaDetails connection={connection} isOwner={isOwner} />
                          ) : connection && provider === 'stripe' ? (
                            <StripeDetails connection={connection} isOwner={isOwner} />
                          ) : connection ? (
                            <ShopifyDetails connection={connection} isOwner={isOwner} />
                          ) : (
                            <>
                              <Benefits items={benefits} />
                              {atLimit(provider) ? (
                                <div className="mt-auto">
                                  <AccountLimitNotice
                                    limit={
                                      provider === 'google_ads'
                                        ? 'maxGoogleAdsAccounts'
                                        : 'maxShopifyStores'
                                    }
                                    label={
                                      provider === 'google_ads'
                                        ? 'Google Ads accounts'
                                        : 'Shopify stores'
                                    }
                                  />
                                </div>
                              ) : provider === 'shopify' && canConnect ? (
                                <div className="mt-auto">
                                  <ShopifyConnect />
                                </div>
                              ) : (
                                <div className="mt-auto flex flex-wrap items-center gap-3">
                                  {provider === 'google_ads' ? (
                                    <GoogleSignInButton
                                      label={connectLabel}
                                      disabled={!canConnect || startGoogleAds.isPending}
                                      onClick={connectGoogleAds}
                                    />
                                  ) : provider === 'tiktok_ads' ? (
                                    <Button
                                      disabled={!canConnect || startTikTok.isPending}
                                      onClick={connectTikTok}
                                    >
                                      {connectLabel}
                                    </Button>
                                  ) : provider === 'meta_ads' ? (
                                    <Button
                                      disabled={!canConnect || startMeta.isPending}
                                      onClick={connectMeta}
                                    >
                                      {connectLabel}
                                    </Button>
                                  ) : provider === 'stripe' ? (
                                    <StripeConnectButton
                                      label={connectLabel}
                                      disabled={!canConnect}
                                    />
                                  ) : (
                                    <Button disabled aria-label={connectLabel}>
                                      Connect
                                    </Button>
                                  )}
                                  <p className="text-sm text-muted-foreground">
                                    {!page.connectable.includes(provider)
                                      ? 'Coming soon'
                                      : isOwner
                                        ? `You will be sent to ${PROVIDER_SITE[provider]} to grant access.`
                                        : 'Only an owner of your organization can connect it.'}
                                  </p>
                                </div>
                              )}
                            </>
                          )}
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              </>
            );
          }}
        </DataState>
        <ZapierCard />
        <p className="text-sm text-muted-foreground">
          Only owners can connect, change or disconnect accounts. Stored sign-ins are encrypted.
        </p>
      </div>
    </>
  );
}
