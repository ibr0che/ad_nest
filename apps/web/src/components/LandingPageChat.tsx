import { useState } from 'react';
import { Link } from 'react-router';
import type { LandingPageDraft, Product } from '@adnest/shared';
import { Answer, Asked } from '@/components/ChatParts';
import { LandingPageCard } from '@/components/LandingPageCard';
import { UpgradePrompt } from '@/components/UpgradePrompt';
import { UsageNote } from '@/components/UsageNote';
import { Button } from '@/components/ui/button';
import { useProducts, useUsageLeft } from '@/hooks/queries';
import { formatDateTime } from '@/lib/format';
import { CONNECTIONS_PATH } from '@/pages/settings/sections';

const SELECT =
  'h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Drafts written within this long of each other, for one product, came from one request. */
const SAME_REQUEST_MS = 2 * 60 * 1000;

export type LandingRefusal = { concept: string | null; why: string };

/**
 * A request for landing pages in the AI chat, answered by AdNest's landing-page writer rather
 * than the chat model, or pages written earlier (from the saved list, `request` null).
 */
export type LandingEntry = {
  kind: 'landing';
  key: string;
  created_at: string;
  /** What the owner typed; null for pages written before this visit. */
  request: string | null;
  state: 'choose' | 'writing' | 'written' | 'failed' | 'upgrade';
  product_title?: string;
  /** The products the words named, when they named more than one. */
  choices?: Product[];
  drafts: LandingPageDraft[];
  refused: LandingRefusal[];
  model?: string;
  error?: string;
};

/**
 * The saved landing pages not already shown in this visit's conversation, grouped as they were
 * written: one entry per product and request.
 */
export function savedLandingEntries(
  drafts: LandingPageDraft[],
  shown: ReadonlySet<string>,
): LandingEntry[] {
  const entries: LandingEntry[] = [];
  const oldestFirst = drafts
    .filter((draft) => !shown.has(draft.id))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const draft of oldestFirst) {
    const last = entries.at(-1);
    const sameRequest =
      last !== undefined &&
      last.drafts[0]?.product_id === draft.product_id &&
      new Date(draft.created_at).getTime() - new Date(last.created_at).getTime() <= SAME_REQUEST_MS;
    if (sameRequest) {
      last.drafts.push(draft);
    } else {
      entries.push({
        kind: 'landing',
        key: `saved-${draft.id}`,
        created_at: draft.created_at,
        request: null,
        state: 'written',
        product_title: draft.product_title,
        drafts: [draft],
        refused: [],
        model: draft.model,
      });
    }
  }
  return entries;
}

/** One landing-page request in the conversation, at whatever stage it is. */
export function LandingExchange({
  entry,
  canPreview,
  writing,
  onWrite,
}: {
  entry: LandingEntry;
  /** Whether "Preview in a sandbox" is available on this server. */
  canPreview: boolean;
  /** True while any landing page is being written: one request at a time. */
  writing: boolean;
  onWrite: (product: Product) => void;
}) {
  return (
    <li className="space-y-4">
      {entry.request ? <Asked>{entry.request}</Asked> : null}
      <Answer meta={`${formatDateTime(entry.created_at)}${entry.model ? ` · ${entry.model}` : ''}`}>
        <LandingAnswer entry={entry} canPreview={canPreview} writing={writing} onWrite={onWrite} />
      </Answer>
    </li>
  );
}

function LandingAnswer({
  entry,
  canPreview,
  writing,
  onWrite,
}: {
  entry: LandingEntry;
  canPreview: boolean;
  writing: boolean;
  onWrite: (product: Product) => void;
}) {
  switch (entry.state) {
    case 'upgrade':
      return (
        <UpgradePrompt capabilities={['LANDING_PAGE_BUILDER']}>
          AdNest writes landing page ideas for a product from its own description, each checked
          against the same copy rules as your ads, and previews them in a temporary sandbox.
        </UpgradePrompt>
      );
    case 'choose':
      return <ChooseProduct choices={entry.choices} writing={writing} onWrite={onWrite} />;
    case 'writing':
      return (
        <p>
          Writing landing page ideas for <strong>{entry.product_title}</strong>…
        </p>
      );
    case 'failed':
      return (
        <div className="space-y-1 rounded-2xl border border-destructive/40 bg-destructive/10 p-4">
          <p className="font-medium text-destructive">
            The landing pages for {entry.product_title ?? 'this product'} could not be written.
          </p>
          <p className="whitespace-pre-line">{entry.error}</p>
        </div>
      );
    case 'written':
      return <WrittenPages entry={entry} canPreview={canPreview} />;
  }
}

function WrittenPages({ entry, canPreview }: { entry: LandingEntry; canPreview: boolean }) {
  const count = entry.drafts.length;
  return (
    <>
      {count === 0 ? (
        <p>
          No page for <strong>{entry.product_title}</strong> passed AdNest’s checks this time. Ask
          again to try once more.
        </p>
      ) : (
        <p>
          {entry.request ? 'I wrote ' : 'Landing page ideas: '}
          {count} {count === 1 ? 'page idea' : 'page ideas'} for{' '}
          <strong>{entry.product_title}</strong>.{' '}
          {canPreview
            ? 'Preview them in a temporary sandbox to open them as a visitor would, or compare them side by side.'
            : 'Each is a preview only.'}{' '}
          Nothing is published to your store.
        </p>
      )}
      {entry.refused.length > 0 ? (
        <details className="text-muted-foreground">
          <summary className="cursor-pointer">
            {entry.refused.length} thing{entry.refused.length === 1 ? '' : 's'} AdNest’s checks left
            out
          </summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {entry.refused.map((item, index) => (
              <li key={index}>
                {item.concept ? `${item.concept}: ` : ''}
                {item.why}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {count > 0 ? (
        <ul className="space-y-4">
          {entry.drafts.map((page) => (
            <LandingPageCard key={page.id} page={page} canDiscard canPreview={canPreview} />
          ))}
        </ul>
      ) : null}
    </>
  );
}

/**
 * Asks which product the pages are for, when the owner's words named none of the store's
 * products, or several.
 */
function ChooseProduct({
  choices,
  writing,
  onWrite,
}: {
  choices?: Product[];
  writing: boolean;
  onWrite: (product: Product) => void;
}) {
  const products = useProducts({ limit: 100, offset: 0 });
  const left = useUsageLeft('maxLandingPageBuilds');
  const list = choices ?? products.data?.data ?? [];
  const [productId, setProductId] = useState('');
  if (!choices && products.isPending) return <p>Reading your products…</p>;
  if (list.length === 0) {
    return (
      <p>
        Landing pages are written for a product in your store.{' '}
        <Link to={CONNECTIONS_PATH} className="font-medium underline">
          Connect and sync Shopify
        </Link>{' '}
        first, then ask again.
      </p>
    );
  }
  const chosen = list.find((product) => product.id === productId);
  return (
    <form
      className="space-y-3 rounded-2xl border bg-card p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (chosen) onWrite(chosen);
      }}
    >
      <label className="block space-y-1">
        <span className="font-medium">
          {choices
            ? 'Your message names more than one product. Which one is the landing page for?'
            : 'Which product is the landing page for?'}
        </span>
        <select
          className={SELECT}
          value={productId}
          onChange={(event) => setProductId(event.target.value)}
        >
          <option value="">Choose a product</option>
          {list.map((product) => (
            <option key={product.id} value={product.id}>
              {product.title}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={!chosen || writing || left === 0}>
          Write page ideas
        </Button>
        <p className="text-xs text-muted-foreground">
          Previews only: nothing is published to your store.
        </p>
        <UsageNote limit="maxLandingPageBuilds" label="landing page builds" className="w-full" />
      </div>
    </form>
  );
}
