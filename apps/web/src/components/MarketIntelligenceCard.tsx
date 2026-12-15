import type { MarketResearch, ResearchCategory, ResearchFinding } from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { ExternalLinkIcon, Loader2Icon, RefreshCwIcon } from '@/components/icons';
import { DataState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useMarketResearch, useRefreshMarketResearch } from '@/hooks/queries';
import { formatDateTime } from '@/lib/format';
import { formatMoney } from '@/lib/money';

const CATEGORY_LABEL: Record<ResearchCategory, string> = {
  search_intent: 'What searchers want',
  keyword_themes: 'Keyword themes',
  search_demand: 'Search demand',
  cpc_pressure: 'Competition and cost per click',
  competitor_positioning: 'How competitors position themselves',
  competitor_offers: 'What competitors offer',
  seasonality: 'Seasonality',
  niche_considerations: 'Things to know in your niche',
  policy: 'Google Ads policies',
};
const SOURCE_LABEL: Record<ResearchFinding['sources'][number]['source_type'], string> = {
  official_google: 'Google',
  customer_website: 'Your website',
  public_web: 'Public web',
};
const ORDER = Object.keys(CATEGORY_LABEL) as ResearchCategory[];
const RANK = { high: 0, medium: 1, low: 2 } as const;

const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, '');

function Finding({ finding }: { finding: ResearchFinding }) {
  return (
    <li className="py-2.5 first:pt-0 last:pb-0">
      <p className="text-sm">{finding.observation}</p>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <Badge variant={finding.basis === 'fact' ? 'success' : 'warning'}>
          {finding.basis === 'fact' ? 'Fact' : 'Inference'}
        </Badge>
        <span>
          {finding.confidence} confidence · {finding.relevance} relevance
        </span>
        {finding.sources.map((source) => (
          <a
            key={source.url}
            href={source.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground"
          >
            {hostOf(source.url)} ({SOURCE_LABEL[source.source_type]})
            <ExternalLinkIcon className="size-3" aria-hidden />
          </a>
        ))}
      </div>
    </li>
  );
}

function Research({ research }: { research: MarketResearch }) {
  const groups = ORDER.map((category) => ({
    category,
    findings: research.findings
      .filter((f) => f.category === category)
      .sort((a, b) => RANK[a.relevance] - RANK[b.relevance]),
  })).filter((g) => g.findings.length > 0);
  return (
    <div className="space-y-5">
      <p className="text-xs text-muted-foreground">
        Checked {formatDateTime(research.finished_at ?? research.started_at)}. Every point links the
        pages it came from. Competitors&rsquo; spend and results are never shown: nobody outside
        their business knows them.
        {research.dropped > 0
          ? ` ${research.dropped} point${research.dropped === 1 ? ' was' : 's were'} left out because no page backed ${research.dropped === 1 ? 'it' : 'them'} or ${research.dropped === 1 ? 'it' : 'they'} guessed at private figures.`
          : ''}
      </p>
      {research.account_terms.length > 0 ? (
        <section>
          <h3 className="mb-2 text-sm font-medium">
            What people searched before clicking your ads (Google Ads, last 30 days)
          </h3>
          <ul className="divide-y text-sm">
            {research.account_terms.map((t) => (
              <li key={t.term} className="flex justify-between gap-3 py-1.5">
                <span className="truncate">{t.term}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {t.clicks} clicks
                  {t.average_cpc_micros !== null && research.account_currency
                    ? ` · ${formatMoney(t.average_cpc_micros, research.account_currency)} per click`
                    : ''}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          The research found nothing it could back with a page. Try again later, or add more to your
          business profile.
        </p>
      ) : (
        groups.map((group) => (
          <section key={group.category}>
            <h3 className="mb-2 text-sm font-medium">{CATEGORY_LABEL[group.category]}</h3>
            <ul className="divide-y">
              {group.findings.map((finding, index) => (
                <Finding key={index} finding={finding} />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

/**
 * Niche Intelligence: how this business competes in Google Search, from public pages and the
 * account's own search terms. Stored research; the web is searched only when an owner refreshes.
 */
export function MarketIntelligenceCard() {
  const { user } = useCurrentUser();
  const query = useMarketResearch();
  const refresh = useRefreshMarketResearch();
  const research = query.data?.research ?? null;
  const running = research?.status === 'running';
  return (
    <Card className="mt-4 p-5">
      <CardHeader className="flex flex-row items-start justify-between gap-3 px-0 pt-0">
        <CardTitle>Market intelligence</CardTitle>
        {user.org_role === 'owner' ? (
          <Button
            variant="outline"
            size="sm"
            disabled={running || refresh.isPending}
            onClick={() => refresh.mutate()}
          >
            {running || refresh.isPending ? (
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <RefreshCwIcon className="size-3.5" aria-hidden />
            )}
            {running ? 'Researching…' : research ? 'Refresh research' : 'Research my market'}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="px-0">
        {refresh.isError ? (
          <p role="alert" className="mb-3 text-sm text-destructive">
            {refresh.error.message}
          </p>
        ) : null}
        <DataState query={query}>
          {({ research: latest }) =>
            !latest ? (
              <p className="text-sm text-muted-foreground">
                AdNest can research how businesses like yours compete in Google Search: what people
                search for, how competitors present themselves, seasons and policies, each point
                with its source.
              </p>
            ) : latest.status === 'running' ? (
              <p className="text-sm text-muted-foreground">
                Researching your market. This takes a few minutes; you can leave this page.
              </p>
            ) : latest.status === 'failed' ? (
              <p className="text-sm text-muted-foreground">{latest.error}</p>
            ) : (
              <Research research={latest} />
            )
          }
        </DataState>
      </CardContent>
    </Card>
  );
}
