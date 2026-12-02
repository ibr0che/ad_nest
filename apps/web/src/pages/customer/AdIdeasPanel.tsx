import { useState } from 'react';
import { Link } from 'react-router';
import { UsageNote } from '@/components/UsageNote';
import { UpgradePrompt } from '@/components/UpgradePrompt';
import type { AdDraft } from '@adnest/shared';
import { RSA_LIMITS } from '@adnest/shared';
import { LightbulbIcon } from '@/components/icons';
import { toast } from 'sonner';
import { useCurrentUser } from '@/auth/AuthContext';
import { DataState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  useAdDrafts,
  useAttention,
  useCampaignDetails,
  useCampaigns,
  useDiscardAdDraft,
  useGenerateAdDrafts,
  useProposeAdDraft,
  useProducts,
  usePlanAllows,
  useUsageLeft,
} from '@/hooks/queries';
import { errorMessage, formatDateTime } from '@/lib/format';

/** The Create page's campaign plans tab (`createPath('plans')`; that page imports this one). */
const PLANS_PATH = '/app/create?view=plans';
const SELECT =
  'h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Google's width: characters in Chinese, Japanese and Korean count as two (as the API checks). */
const width = (text: string) =>
  [...text].reduce((total, char) => total + (/[ᄀ-ᅟ⺀-꓏가-힣豈-﫿＀-｠]/u.test(char) ? 2 : 1), 0);

/**
 * Ad ideas: responsive search ads the AI writes for a Google Ads campaign, one per concept
 * from AdNest's library, each line checked by AdNest before it is shown. They are drafts
 * to review: nothing here changes Google Ads.
 */
export function AdIdeasPanel() {
  const { user } = useCurrentUser();
  const isOwner = user.org_role === 'owner';
  const drafts = useAdDrafts();
  const attention = useAttention();
  // Campaigns whose ads people click less while what they sell still pays (worked out by
  // the API): fresh ideas may win the clicks back.
  const suggested = (attention.data?.items ?? []).filter(
    (item) => item.kind === 'fresh_creative' && item.campaign_id,
  );
  const [campaignId, setCampaignId] = useState('');

  return (
    <div className="space-y-4">
      {suggested.length > 0 ? (
        <Card className="p-5">
          <CardHeader className="px-0 pt-0">
            <CardTitle>Suggested: fresh ideas for</CardTitle>
          </CardHeader>
          <CardContent className="px-0">
            <ul className="divide-y">
              {suggested.map((item) => (
                <li
                  key={item.campaign_id}
                  className="flex flex-wrap items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                >
                  <span className="min-w-0 flex-1 basis-64">
                    <span className="block text-sm font-medium">{item.title}</span>
                    {item.detail ? (
                      <span className="block text-xs text-muted-foreground">{item.detail}</span>
                    ) : null}
                  </span>
                  {isOwner ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setCampaignId(item.campaign_id!)}
                    >
                      Write ideas for this campaign
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
      {isOwner ? <WriteIdeas campaignId={campaignId} setCampaignId={setCampaignId} /> : null}
      <DataState
        query={drafts}
        loadingRows={2}
        isEmpty={(list) => list.data.length === 0}
        empty={{
          title: 'No ad ideas yet',
          description: isOwner
            ? 'Choose a campaign above and AdNest’s AI writes a few ads, each on a different idea.'
            : 'An owner can ask AdNest’s AI to write ad ideas for a campaign.',
        }}
      >
        {(list) => (
          <ul className="grid gap-4 lg:grid-cols-2">
            {list.data.map((draft) => (
              <DraftCard key={draft.id} draft={draft} canDiscard={isOwner} />
            ))}
          </ul>
        )}
      </DataState>
    </div>
  );
}

function WriteIdeas({
  campaignId,
  setCampaignId,
}: {
  campaignId: string;
  setCampaignId: (id: string) => void;
}) {
  const ideasLeft = useUsageLeft('maxCreativeGenerations');
  const campaigns = useCampaigns({ limit: 100, offset: 0 });
  const products = useProducts({ limit: 100, offset: 0 });
  const google = (campaigns.data?.data ?? []).filter(
    (c) => c.source === 'google_ads' && c.status !== 'removed',
  );
  const [adGroupId, setAdGroupId] = useState('');
  const [productId, setProductId] = useState('');
  const [note, setNote] = useState('');
  const details = useCampaignDetails(campaignId || null);
  const adGroups = details.data?.google?.ad_groups ?? [];
  // A campaign with one ad group uses it; with several, the owner picks one (the API refuses
  // to guess). Until the groups are known the field says why it cannot be used yet.
  const onlyGroup = adGroups.length === 1 ? adGroups[0]! : null;
  const chosenGroup = adGroupId || onlyGroup?.id || '';
  const loadingGroups = Boolean(campaignId) && details.isLoading;
  const groupPrompt = !campaignId
    ? 'Choose a campaign first'
    : loadingGroups
      ? 'Loading ad groups…'
      : details.isError
        ? 'Could not load the ad groups'
        : adGroups.length === 0
          ? 'No ad groups found in this campaign'
          : 'Choose an ad group';
  // A campaign with no ad group cannot take a new ad; a new campaign is the way.
  const noAdGroup =
    Boolean(campaignId) &&
    !details.isLoading &&
    !details.isError &&
    Boolean(details.data?.google) &&
    adGroups.length === 0;
  const generate = useGenerateAdDrafts();
  const [refused, setRefused] = useState<Array<{ concept: string | null; why: string }>>([]);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!campaignId) return;
    setRefused([]);
    generate.mutate(
      {
        campaign_id: campaignId,
        ...(chosenGroup ? { ad_group_id: chosenGroup } : {}),
        ...(productId ? { product_id: productId } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
      {
        onSuccess: (result) => {
          setRefused(result.refused);
          toast.success(
            result.drafts.length === 0
              ? 'No idea passed AdNest’s checks this time'
              : `${result.drafts.length} ad idea${result.drafts.length === 1 ? '' : 's'} written`,
          );
        },
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  }

  return (
    <Card className="p-5">
      <CardHeader className="px-0 pt-0">
        <CardTitle className="flex items-center gap-2">
          <LightbulbIcon className="size-5" aria-hidden />
          Write ad ideas
        </CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        {google.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Connect and sync Google Ads to write ad ideas for its campaigns.
          </p>
        ) : (
          <form onSubmit={submit} className="grid gap-3 md:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span className="text-muted-foreground">Campaign</span>
              <select
                className={SELECT}
                value={campaignId}
                onChange={(event) => {
                  setCampaignId(event.target.value);
                  setAdGroupId('');
                }}
                required
              >
                <option value="">Choose a campaign</option>
                {google.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="text-muted-foreground">Ad group</span>
              <select
                className={SELECT}
                value={chosenGroup}
                onChange={(event) => setAdGroupId(event.target.value)}
                disabled={adGroups.length === 0}
                required={adGroups.length > 1}
              >
                {onlyGroup ? null : <option value="">{groupPrompt}</option>}
                {adGroups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="text-muted-foreground">Product (optional)</span>
              <select
                className={SELECT}
                value={productId}
                onChange={(event) => setProductId(event.target.value)}
              >
                <option value="">No particular product</option>
                {(products.data?.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="text-muted-foreground">Anything to keep in mind (optional)</span>
              <Input
                value={note}
                maxLength={300}
                onChange={(event) => setNote(event.target.value)}
                placeholder="For example: gifts for coffee lovers"
              />
            </label>
            <div className="flex flex-wrap items-center gap-3 md:col-span-2">
              {noAdGroup ? (
                <p className="w-full rounded-lg border p-3 text-sm">
                  This campaign has no ad group yet, so a new ad has nowhere to go.{' '}
                  <Link to={PLANS_PATH} className="font-medium underline">
                    Build a new campaign
                  </Link>{' '}
                  instead: AdNest writes its ad groups, keywords and ads.
                </p>
              ) : null}
              <Button
                type="submit"
                disabled={!campaignId || generate.isPending || ideasLeft === 0 || noAdGroup}
              >
                {generate.isPending ? 'Writing… (up to a minute)' : 'Write ad ideas'}
              </Button>
              <p className="text-xs text-muted-foreground">
                Drafts only. An idea you propose goes live only after approval, and paused.
              </p>
              <UsageNote
                limit="maxCreativeGenerations"
                label="ad idea batches"
                className="w-full"
              />
            </div>
          </form>
        )}
        {refused.length > 0 ? (
          <details className="mt-3 text-sm text-muted-foreground">
            <summary className="cursor-pointer">
              {refused.length} thing{refused.length === 1 ? '' : 's'} AdNest’s checks left out
            </summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {refused.map((item, index) => (
                <li key={index}>
                  {item.concept ? `${item.concept}: ` : ''}
                  {item.why}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </CardContent>
    </Card>
  );
}

const STATE_LABEL = {
  proposed: 'Waiting for approval',
  live: 'In Google Ads, paused',
} as const;

function DraftCard({ draft, canDiscard }: { draft: AdDraft; canDiscard: boolean }) {
  const canPutLive = usePlanAllows('GOOGLE_ADS_WRITE', 'CREATIVE_STUDIO');
  const discard = useDiscardAdDraft();
  const propose = useProposeAdDraft();
  const busy = discard.isPending || propose.isPending;
  const host = (() => {
    try {
      return new URL(draft.final_url).host;
    } catch {
      return draft.final_url;
    }
  })();
  const display = [host, draft.path1, draft.path2].filter(Boolean).join('/');

  return (
    <li className="space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Badge variant="secondary">{draft.concept_name}</Badge>
          {/* No author: Autopilot wrote it after a sync, for the owner's approval. */}
          {draft.created_by === null ? (
            <Badge variant="outline" className="ml-2">
              Written by Autopilot
            </Badge>
          ) : null}
          <p className="mt-1 text-xs text-muted-foreground">
            {draft.ad_group_name ? `Ad group ${draft.ad_group_name} · ` : ''}
            {formatDateTime(draft.created_at)}
          </p>
        </div>
        {draft.status === 'proposed' || draft.status === 'live' ? (
          <Badge variant={draft.status === 'live' ? 'default' : 'secondary'}>
            {STATE_LABEL[draft.status]}
          </Badge>
        ) : canDiscard ? (
          <div className="flex gap-2">
            {canPutLive === false ? (
              <UpgradePrompt compact capabilities={['GOOGLE_ADS_WRITE', 'CREATIVE_STUDIO']}>
                Put an idea live in Google Ads, paused, after your approval.
              </UpgradePrompt>
            ) : (
              <Button
                size="sm"
                variant="approve"
                disabled={busy || !draft.ad_group_id}
                title={draft.ad_group_id ? undefined : 'This draft has no ad group'}
                onClick={() =>
                  propose.mutate(draft.id, {
                    onSuccess: () => toast.success('Waiting for approval on the Approvals page'),
                    onError: (error) => toast.error(errorMessage(error)),
                  })
                }
              >
                Propose to put live
              </Button>
            )}
            <Button
              size="sm"
              variant="reject"
              disabled={busy}
              onClick={() =>
                discard.mutate(draft.id, { onError: (error) => toast.error(errorMessage(error)) })
              }
            >
              Discard
            </Button>
          </div>
        ) : null}
      </div>
      <p className="truncate text-xs text-muted-foreground">{display}</p>
      <section>
        <h3 className="mb-1 text-xs font-semibold text-muted-foreground">
          Headlines ({draft.headlines.length})
        </h3>
        <ul className="space-y-0.5 text-sm">
          {draft.headlines.map((line) => (
            <li key={line} className="flex justify-between gap-3">
              <span>{line}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {width(line)}/{RSA_LIMITS.headlineLength}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3 className="mb-1 text-xs font-semibold text-muted-foreground">
          Descriptions ({draft.descriptions.length})
        </h3>
        <ul className="space-y-1 text-sm">
          {draft.descriptions.map((line) => (
            <li key={line} className="flex justify-between gap-3">
              <span>{line}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {width(line)}/{RSA_LIMITS.descriptionLength}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <p className="truncate text-xs text-muted-foreground">Leads to {draft.final_url}</p>
    </li>
  );
}
