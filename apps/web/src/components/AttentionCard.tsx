import type { AttentionItem } from '@adnest/shared';
import { ArrowRightIcon, CircleAlert, CircleCheck, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { DataState } from '@/components/states';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAttention } from '@/hooks/queries';

const REVIEW_PATH: Record<AttentionItem['review'], string> = {
  connections: '/app/connections',
  products: '/app/campaigns?view=products',
  approvals: '/app/approvals',
  campaigns: '/app/campaigns',
  ideas: '/app/campaigns?view=ideas',
  plan: '/app/settings',
};

/** Items shown before "Show all". */
const FIRST_ITEMS = 5;

/**
 * "N things need your attention": what the API found in AdNest's own copies (connections
 * that stopped working, stock running out, changes waiting, spend without results), most
 * important first, each with a link to where it can be dealt with.
 */
export function AttentionCard() {
  const attention = useAttention();
  const [showAll, setShowAll] = useState(false);

  return (
    <Card className="p-5">
      <DataState query={attention} loadingRows={2}>
        {(data) => {
          const shown = showAll ? data.items : data.items.slice(0, FIRST_ITEMS);
          return (
            <>
              <CardHeader className="px-0 pt-0">
                <CardTitle className="flex items-center gap-2">
                  {data.count === 0 ? (
                    <>
                      <CircleCheck className="size-5 text-primary" aria-hidden />
                      Nothing needs your attention
                    </>
                  ) : (
                    `${data.count} ${data.count === 1 ? 'thing needs' : 'things need'} your attention`
                  )}
                </CardTitle>
              </CardHeader>
              {data.count > 0 && (
                <CardContent className="px-0">
                  <ul className="divide-y">
                    {shown.map((item, index) => (
                      <li
                        key={`${item.kind}-${index}`}
                        className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0"
                      >
                        {item.severity === 'urgent' ? (
                          <TriangleAlert
                            className="mt-0.5 size-4 shrink-0 text-destructive"
                            aria-label="Urgent"
                          />
                        ) : (
                          <CircleAlert
                            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                            aria-hidden
                          />
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium">{item.title}</span>
                          {item.detail && (
                            <span className="block text-xs text-muted-foreground">
                              {item.detail}
                            </span>
                          )}
                        </span>
                        <Link
                          to={REVIEW_PATH[item.review]}
                          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-3 py-1 text-xs font-medium hover:bg-foreground/5"
                        >
                          Review
                          <ArrowRightIcon className="size-3.5" aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                  {data.items.length > FIRST_ITEMS && (
                    <button
                      type="button"
                      onClick={() => setShowAll((value) => !value)}
                      className="mt-3 text-xs font-medium text-muted-foreground underline hover:text-foreground"
                    >
                      {showAll ? 'Show fewer' : `Show all ${data.items.length}`}
                    </button>
                  )}
                </CardContent>
              )}
            </>
          );
        }}
      </DataState>
    </Card>
  );
}
