import { Link, useSearchParams } from 'react-router';
import { BusinessSummaryCard } from '@/components/BusinessSummaryCard';
import { OTHER_COLOR, SERIES_COLORS } from '@/components/charts';
import { CompetitiveMapCard } from '@/components/CompetitiveMap';
import { GrowBar } from '@/components/GrowBar';
import { LocalNav } from '@/components/LocalNav';
import { MarketIntelligenceCard } from '@/components/MarketIntelligenceCard';
import { MoneyFlowCard } from '@/components/MoneyFlowCard';
import { NestMark } from '@/components/NestMark';
import { OpportunityRadarCard } from '@/components/OpportunityRadar';
import { CampaignHealthCard, FlightPlansCard, PulseCard } from '@/components/PulseCards';
import { SpendHistoryCard } from '@/components/SpendHistoryCard';
import { StripeRevenueCard } from '@/components/StripeRevenueCard';
import { DataState } from '@/components/states';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useCampaigns, useConnections } from '@/hooks/queries';
import { usePageTitle } from '@/hooks/usePageTitle';
import { formatMoney } from '@/lib/money';
import { CONNECTIONS_PATH } from '@/pages/settings/sections';
import { ALL_CAMPAIGNS } from './OverviewPage';

/**
 * The Overview's Performance and Insights views. Their own module, loaded with the view, so
 * the charts and research cards are not part of the Summary's (or any other page's) code.
 */

/** Performance: where the money went and what it brought back. */
export function OverviewPerformance() {
  usePageTitle('Performance');
  const connections = useConnections();
  return (
    <>
      <SpendByCampaignCard />
      <SpendHistoryCard />
      <MoneyFlowCard className="mt-4" />
      <BusinessSummaryCard />
      {connections.data?.data.some((c) => c.provider === 'stripe') ? <StripeRevenueCard /> : null}
    </>
  );
}

/** This month's spend, campaign by campaign: the breakdown behind the Summary's tile. */
function SpendByCampaignCard() {
  const campaigns = useCampaigns(ALL_CAMPAIGNS);
  return (
    <Card className="p-5">
      <CardHeader className="px-0 pt-0">
        <CardTitle>Spend by campaign</CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        <DataState query={campaigns} loadingRows={3}>
          {(data) => {
            const top = data.data
              .filter((c) => c.status !== 'removed')
              .sort((a, b) => b.spend_month_micros - a.spend_month_micros)
              .slice(0, 5);
            const maxSpend = Math.max(1, ...top.map((c) => c.spend_month_micros));
            return top.length === 0 ? (
              <div className="relative overflow-hidden py-6 text-center text-sm text-muted-foreground">
                <NestMark fragment className="mx-auto mb-2 h-12 w-auto" />
                No campaigns yet.{' '}
                <Link to={CONNECTIONS_PATH} className="font-medium text-brand underline">
                  Connect Google Ads
                </Link>{' '}
                to see them here.
              </div>
            ) : (
              <>
                <p className="mb-3 text-xs text-muted-foreground">This month so far</p>
                <ul className="space-y-3">
                  {top.map((campaign, index) => (
                    <li key={campaign.id}>
                      <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                        <span className="truncate font-medium">{campaign.name}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {formatMoney(campaign.spend_month_micros, campaign.currency)}
                        </span>
                      </div>
                      <GrowBar
                        percent={(campaign.spend_month_micros / maxSpend) * 100}
                        color={SERIES_COLORS[index] ?? OTHER_COLOR}
                      />
                    </li>
                  ))}
                </ul>
              </>
            );
          }}
        </DataState>
      </CardContent>
    </Card>
  );
}

/**
 * Insights: account guidance first (what needs attention, what to do), market research on its
 * own choice so the long research cards neither load nor scroll by unless asked for.
 */
export function OverviewInsights() {
  usePageTitle('Insights');
  const [params] = useSearchParams();
  const research = params.get('topic') === 'research';
  return (
    <>
      <LocalNav
        label="Insights topics"
        className="mb-4"
        items={[
          { to: '/app/insights', label: 'Account guidance', current: !research },
          { to: '/app/insights?topic=research', label: 'Market research', current: research },
        ]}
      />
      {research ? (
        <>
          <MarketIntelligenceCard />
          <CompetitiveMapCard />
        </>
      ) : (
        <div className="grid gap-4">
          <PulseCard />
          <div className="grid gap-4 lg:grid-cols-2">
            <OpportunityRadarCard />
            <CampaignHealthCard />
          </div>
          <FlightPlansCard />
        </div>
      )}
    </>
  );
}
