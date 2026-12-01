import { useEffect, useState } from 'react';
import { UsageNote } from '@/components/UsageNote';
import { UpgradePrompt } from '@/components/UpgradePrompt';
import type { LandingPageDraft } from '@adnest/shared';
import { ExternalLinkIcon, LayoutTemplateIcon } from '@/components/icons';
import { toast } from 'sonner';
import { useCurrentUser } from '@/auth/AuthContext';
import { DataState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  useDiscardLandingPage,
  usePreviewLandingPage,
  useGenerateLandingPages,
  useLandingPages,
  useProducts,
  usePlanAllows,
  useUsageLeft,
} from '@/hooks/queries';
import { errorMessage, formatDateTime } from '@/lib/format';

const SELECT =
  'h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/**
 * Landing-page variants: alternative product pages the AI writes and AdNest builds, shown
 * as a preview in a sandboxed frame (no script runs there). Nothing is published to the
 * store from here.
 */
export function LandingPagesPanel() {
  const { user } = useCurrentUser();
  const isOwner = user.org_role === 'owner';
  const pages = useLandingPages();

  return (
    <div className="space-y-4">
      {isOwner ? <WritePages /> : null}
      <DataState
        query={pages}
        loadingRows={2}
        isEmpty={(list) => list.data.length === 0}
        empty={{
          title: 'No landing pages yet',
          description: isOwner
            ? 'Choose a product above and AdNest’s AI writes two page ideas, each on a different idea.'
            : 'An owner can ask AdNest’s AI to write landing page ideas for a product.',
        }}
      >
        {(list) => (
          <ul className="space-y-4">
            {list.data.map((page) => (
              <PageCard
                key={page.id}
                page={page}
                canDiscard={isOwner}
                canPreview={isOwner && list.sandbox_preview === true}
              />
            ))}
          </ul>
        )}
      </DataState>
    </div>
  );
}

function WritePages() {
  const canBuild = usePlanAllows('LANDING_PAGE_BUILDER');
  const pagesLeft = useUsageLeft('maxLandingPageBuilds');
  const products = useProducts({ limit: 100, offset: 0 });
  const [productId, setProductId] = useState('');
  const [note, setNote] = useState('');
  const generate = useGenerateLandingPages();
  const [refused, setRefused] = useState<Array<{ concept: string | null; why: string }>>([]);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!productId) return;
    setRefused([]);
    generate.mutate(
      { product_id: productId, ...(note.trim() ? { note: note.trim() } : {}) },
      {
        onSuccess: (result) => {
          setRefused(result.refused);
          toast.success(
            result.drafts.length === 0
              ? 'No page passed AdNest’s checks this time'
              : `${result.drafts.length} page idea${result.drafts.length === 1 ? '' : 's'} written`,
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
          <LayoutTemplateIcon className="size-5" aria-hidden />
          Write landing page ideas
        </CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        {canBuild === false ? (
          <UpgradePrompt capabilities={['LANDING_PAGE_BUILDER']}>
            AdNest writes landing page variants for a product from its own description, each checked
            against the same copy rules as your ads.
          </UpgradePrompt>
        ) : (products.data?.data.length ?? 0) === 0 ? (
          <p className="text-sm text-muted-foreground">
            Connect and sync Shopify to write landing pages for its products.
          </p>
        ) : (
          <form onSubmit={submit} className="grid gap-3 md:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span className="text-muted-foreground">Product</span>
              <select
                className={SELECT}
                value={productId}
                onChange={(event) => setProductId(event.target.value)}
                required
              >
                <option value="">Choose a product</option>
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
                placeholder="For example: for beginners"
              />
            </label>
            <div className="flex flex-wrap items-center gap-3 md:col-span-2">
              <Button type="submit" disabled={!productId || generate.isPending || pagesLeft === 0}>
                {generate.isPending ? 'Writing… (up to a minute)' : 'Write page ideas'}
              </Button>
              <p className="text-xs text-muted-foreground">
                Previews only: nothing is published to your store.
              </p>
              <UsageNote
                limit="maxLandingPageBuilds"
                label="landing page builds"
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

function PageCard({
  page,
  canDiscard,
  canPreview,
}: {
  page: LandingPageDraft;
  canDiscard: boolean;
  canPreview: boolean;
}) {
  const discard = useDiscardLandingPage();
  const preview = usePreviewLandingPage();
  const live = preview.data ?? null;
  const { reset } = preview;
  // The address stops working when the sandbox is deleted, so the link goes then too.
  useEffect(() => {
    if (!live) return;
    const timer = setTimeout(reset, Math.max(new Date(live.expires_at).getTime() - Date.now(), 0));
    return () => clearTimeout(timer);
  }, [live, reset]);
  return (
    <li className="space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Badge variant="secondary">{page.concept_name}</Badge>
          <p className="mt-1 text-sm font-medium">{page.product_title}</p>
          <p className="text-xs text-muted-foreground">
            {formatDateTime(page.created_at)} · button leads to {page.target_url}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canPreview ? (
            <Button
              size="sm"
              variant="outline"
              disabled={preview.isPending}
              onClick={() =>
                preview.mutate(page.id, { onError: (error) => toast.error(errorMessage(error)) })
              }
            >
              {preview.isPending
                ? 'Preparing preview…'
                : live
                  ? 'New preview'
                  : 'Preview in a sandbox'}
            </Button>
          ) : null}
          {canDiscard ? (
            <Button
              size="sm"
              variant="reject"
              disabled={discard.isPending}
              onClick={() =>
                discard.mutate(page.id, { onError: (error) => toast.error(errorMessage(error)) })
              }
            >
              Discard
            </Button>
          ) : null}
        </div>
      </div>
      {live ? (
        <div className="space-y-1 text-sm">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <PreviewLink href={live.preview_url}>Open this page</PreviewLink>
            {live.compare_url ? (
              <PreviewLink href={live.compare_url}>
                Compare all {live.variants} ideas side by side
              </PreviewLink>
            ) : null}
          </div>
          <p className="text-muted-foreground">
            Served from a temporary sandbox until {formatDateTime(live.expires_at)}, then deleted.
            Anyone with the link can open it until then. The preview host first shows a short
            notice; choose “I Understand, Continue” to see the page.
          </p>
        </div>
      ) : null}
      {/* No script, no same-origin access, no forms, no pop-ups: a picture of the page. */}
      <iframe
        title={`Preview: ${page.content.headline}`}
        sandbox=""
        srcDoc={page.html}
        className="h-[32rem] w-full rounded-md border bg-white"
      />
      <p className="text-xs text-muted-foreground">
        Preview only. Not published to your store.
        {page.target_url_built
          ? ' Shopify gave no public address for this product (for example because the store has a password), so AdNest built the usual one; it may not open for visitors.'
          : ''}
      </p>
    </li>
  );
}

function PreviewLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 font-medium text-primary underline underline-offset-4"
    >
      {children}
      <ExternalLinkIcon className="size-4" />
    </a>
  );
}
