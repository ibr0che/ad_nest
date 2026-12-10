import { useEffect } from 'react';
import type { LandingPageDraft } from '@adnest/shared';
import { ExternalLinkIcon } from '@/components/icons';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useDiscardLandingPage, usePreviewLandingPage } from '@/hooks/queries';
import { errorMessage, formatDateTime } from '@/lib/format';

/**
 * One landing-page variant the AI wrote and AdNest built: a picture of it in a sandboxed frame
 * (no script runs there), "Preview in a sandbox" to serve it from a temporary sandbox, and
 * Discard. Nothing is published to the store from here.
 */
export function LandingPageCard({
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
  const discarded = page.status === 'discarded' || discard.isSuccess;
  return (
    <li className="space-y-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Badge variant="secondary">{page.concept_name}</Badge>
          <p className="mt-1 text-sm font-medium">{page.product_title}</p>
          <p className="text-xs break-all text-muted-foreground">
            {formatDateTime(page.created_at)} · button leads to {page.target_url}
          </p>
        </div>
        {discarded ? (
          <p className="text-xs text-muted-foreground">Discarded</p>
        ) : (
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
        )}
      </div>
      {live && !discarded ? (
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
      {discarded ? null : (
        <>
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
        </>
      )}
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
