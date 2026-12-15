import { useState } from 'react';
import { Link } from 'react-router';
import { LANDING_PAGE_NOTE_MAX, type LandingPageDraft, type Product } from '@adnest/shared';
import { LandingPageCard } from '@/components/LandingPageCard';
import { Button } from '@/components/ui/button';
import { useProducts } from '@/hooks/queries';
import { formatDateTime } from '@/lib/format';
import { CONNECTIONS_PATH } from '@/pages/settings/sections';

const FIELD =
  'w-full rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Drafts written within this long of each other, for one product, came from one request. */
const SAME_REQUEST_MS = 2 * 60 * 1000;

export type LandingRefusal = { concept: string | null; why: string };

/** Landing page ideas for one product: being written, written, or failed. */
export type LandingEntry = {
  key: string;
  created_at: string;
  state: 'writing' | 'written' | 'failed';
  product_title?: string;
  drafts: LandingPageDraft[];
  refused: LandingRefusal[];
  model?: string;
  error?: string;
};

/**
 * The saved landing pages not already shown, grouped as they were written: one entry per
 * product and request, newest first.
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
        key: `saved-${draft.id}`,
        created_at: draft.created_at,
        state: 'written',
        product_title: draft.product_title,
        drafts: [draft],
        refused: [],
        model: draft.model,
      });
    }
  }
  return entries.reverse();
}

/** One set of landing page ideas, at whatever stage it is. */
export function LandingIdeas({ entry, canPreview }: { entry: LandingEntry; canPreview: boolean }) {
  return (
    <li className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {formatDateTime(entry.created_at)}
        {entry.model ? ` · ${entry.model}` : ''}
      </p>
      {entry.state === 'writing' ? (
        <p>
          Writing landing page ideas for <strong>{entry.product_title}</strong>…
        </p>
      ) : entry.state === 'failed' ? (
        <div className="space-y-1 rounded-xl border border-destructive/40 bg-destructive/10 p-4">
          <p className="font-medium text-destructive">
            The landing pages for {entry.product_title ?? 'this product'} could not be written.
          </p>
          <p className="whitespace-pre-line">{entry.error}</p>
        </div>
      ) : (
        <WrittenPages entry={entry} canPreview={canPreview} />
      )}
    </li>
  );
}

function WrittenPages({ entry, canPreview }: { entry: LandingEntry; canPreview: boolean }) {
  const count = entry.drafts.length;
  return (
    <>
      {count === 0 ? (
        <p>
          No page for <strong>{entry.product_title}</strong> passed AdNest’s checks this time. Try
          again to write another set.
        </p>
      ) : (
        <p>
          {count} {count === 1 ? 'page idea' : 'page ideas'} for{' '}
          <strong>{entry.product_title}</strong>.{' '}
          {canPreview
            ? 'Preview them in a temporary sandbox to open them as a visitor would.'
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

/** Chooses the product the pages are for, with an optional note for the writer. */
export function ChooseProduct({
  writing,
  onWrite,
}: {
  writing: boolean;
  onWrite: (product: Product, note: string) => void;
}) {
  const products = useProducts({ limit: 100, offset: 0 });
  const list = products.data?.data ?? [];
  const [productId, setProductId] = useState('');
  const [note, setNote] = useState('');
  if (products.isPending) return <p className="text-sm">Reading your products…</p>;
  if (list.length === 0) {
    return (
      <p className="text-sm">
        Landing pages are written for a product in your store.{' '}
        <Link to={CONNECTIONS_PATH} className="font-medium underline">
          Connect and sync Shopify
        </Link>{' '}
        first.
      </p>
    );
  }
  const chosen = list.find((product) => product.id === productId);
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (chosen) onWrite(chosen, note.trim());
      }}
    >
      <label className="block space-y-1 text-sm">
        <span className="font-medium">Product</span>
        <select
          className={`${FIELD} h-9`}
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
      <label className="block space-y-1 text-sm">
        <span className="font-medium">Anything to stress (optional)</span>
        <input
          className={`${FIELD} h-9`}
          value={note}
          maxLength={LANDING_PAGE_NOTE_MAX}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={!chosen || writing}>
          {writing ? 'Writing…' : 'Write page ideas'}
        </Button>
        <p className="text-xs text-muted-foreground">
          Previews only: nothing is published to your store.
        </p>
      </div>
    </form>
  );
}
