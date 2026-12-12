import type { ReactNode } from 'react';
import {
  SAMPLE_CAMPAIGN_SOURCE,
  type Campaign,
  type CampaignDetails,
  type GoogleCampaignDetails,
} from '@adnest/shared';
import { DataState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useCampaignDetails } from '@/hooks/queries';
import { CAMPAIGN_STATUS_LABELS, formatDateTime } from '@/lib/format';
import { formatMoney } from '@/lib/money';

const number = new Intl.NumberFormat();
const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 2 });
// Dates from Google are calendar days in the account's time zone: shown as written.
const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const formatDay = (date: string) => day.format(new Date(`${date}T00:00:00Z`));

function Facts({ items }: { items: Array<[label: string, value: ReactNode]> }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="font-medium tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </section>
  );
}

const missing = <p className="text-muted-foreground">Google Ads did not provide this.</p>;

function GoogleDetails({
  google,
  currency,
  tracking = true,
}: {
  google: GoogleCampaignDetails;
  currency: string;
  /** False for a campaign set up without conversion tracking: no conversion figures. */
  tracking?: boolean;
}) {
  const { settings, last_30_days: period, ad_groups: adGroups } = google;
  const totals = period?.totals;
  // Newest first, and only the most recent fortnight: the totals above cover the rest.
  const recentDays = period ? [...period.days].reverse().slice(0, 14) : [];

  return (
    <>
      <Section title="Settings in Google Ads">
        {settings ? (
          <Facts
            items={[
              ['Type', settings.channel_type ?? '—'],
              ['Bidding', settings.bidding_strategy ?? '—'],
              ['Delivery', settings.primary_status ?? settings.serving_status ?? '—'],
              ['Started', settings.start_date ? formatDay(settings.start_date) : '—'],
              ['Ends', settings.end_date ? formatDay(settings.end_date) : 'No end date'],
            ]}
          />
        ) : (
          missing
        )}
      </Section>

      <Section title="Last 30 days">
        {totals ? (
          <>
            <Facts
              items={[
                ['Spend', formatMoney(totals.cost_micros, currency)],
                ['Impressions', number.format(totals.impressions)],
                ['Clicks', number.format(totals.clicks)],
                [
                  'Click rate',
                  totals.impressions > 0 ? percent.format(totals.clicks / totals.impressions) : '—',
                ],
                [
                  'Cost per click',
                  totals.clicks > 0
                    ? formatMoney(Math.round(totals.cost_micros / totals.clicks), currency)
                    : '—',
                ],
                ...(tracking
                  ? ([
                      ['Conversions', decimal.format(totals.conversions)],
                      [
                        'Cost per conversion',
                        totals.conversions > 0
                          ? formatMoney(
                              Math.round(totals.cost_micros / totals.conversions),
                              currency,
                            )
                          : '—',
                      ],
                      ['Conversion value', formatMoney(totals.conversions_value_micros, currency)],
                    ] satisfies Array<[string, ReactNode]>)
                  : []),
              ]}
            />
            {tracking ? null : (
              <p className="text-muted-foreground">
                Set up without conversion tracking, so it is judged by impressions, clicks, click
                rate, cost per click and spend. AdNest does not read reach (unique people) or calls
                from Google yet.
              </p>
            )}
            {recentDays.length === 0 ? (
              <p className="text-muted-foreground">
                Google Ads reports no activity in the last 30 days. Test accounts never report any.
              </p>
            ) : (
              <div className="overflow-hidden rounded-xl border bg-card">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Day</TableHead>
                      <TableHead className="text-right">Spend</TableHead>
                      <TableHead className="text-right">Impressions</TableHead>
                      <TableHead className="text-right">Clicks</TableHead>
                      <TableHead className="text-right">Conversions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {recentDays.map((row) => (
                      <TableRow key={row.date}>
                        <TableCell className="whitespace-nowrap">{formatDay(row.date)}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatMoney(row.cost_micros, currency)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {number.format(row.impressions)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {number.format(row.clicks)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {decimal.format(row.conversions)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </>
        ) : (
          missing
        )}
      </Section>

      <Section title="Ad groups">
        {!adGroups ? (
          missing
        ) : adGroups.length === 0 ? (
          <p className="text-muted-foreground">This campaign has no ad groups.</p>
        ) : (
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Ad group</TableHead>
                  <TableHead className="text-right">Spend</TableHead>
                  <TableHead className="text-right">Clicks</TableHead>
                  <TableHead className="text-right">Conversions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {adGroups.map((group) => (
                  <TableRow key={group.id}>
                    <TableCell className="whitespace-normal">
                      <span className="font-medium">{group.name}</span>
                      {group.status === 'paused' ? (
                        <Badge variant="secondary" className="ml-2">
                          Paused
                        </Badge>
                      ) : null}
                      {group.type ? (
                        <span className="block text-xs text-muted-foreground">{group.type}</span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatMoney(group.cost_micros, currency)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {number.format(group.clicks)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {decimal.format(group.conversions)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>

      <p className="text-xs text-muted-foreground">
        Read from Google Ads {formatDateTime(google.fetched_at)}. Ad group figures are for the last
        30 days.
      </p>
    </>
  );
}

function Details({ details }: { details: CampaignDetails }) {
  const { campaign, google, unavailable } = details;
  const tracking = details.conversion_tracking_enabled !== false;
  return (
    <div className="space-y-6">
      <Section title="In AdNest">
        <Facts
          items={[
            ['Status', CAMPAIGN_STATUS_LABELS[campaign.status]],
            [
              'Daily budget',
              campaign.daily_budget_micros === null
                ? '—'
                : formatMoney(campaign.daily_budget_micros, campaign.currency),
            ],
            ['Spend this month', formatMoney(campaign.spend_month_micros, campaign.currency)],
            ['Clicks this month', number.format(campaign.clicks_month)],
            ...(tracking
              ? ([
                  ['Conversions this month', number.format(campaign.conversions_month)],
                ] satisfies Array<[string, ReactNode]>)
              : []),
            ['Last synced', formatDateTime(campaign.synced_at)],
          ]}
        />
      </Section>
      {google ? (
        <GoogleDetails google={google} currency={campaign.currency} tracking={tracking} />
      ) : (
        <p className="rounded-lg border border-dashed p-4 text-muted-foreground">
          {campaign.source === SAMPLE_CAMPAIGN_SOURCE
            ? 'This is a made-up sample campaign, so there is nothing more to read from Google Ads.'
            : (unavailable ?? 'More details are not available right now.')}
        </p>
      )}
    </div>
  );
}

/** A side panel with everything known about one campaign; closed when `campaign` is null. */
export function CampaignDetailsSheet({
  campaign,
  onClose,
}: {
  campaign: Campaign | null;
  onClose: () => void;
}) {
  const details = useCampaignDetails(campaign?.id ?? null);

  return (
    <Sheet open={campaign !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{campaign?.name ?? 'Campaign'}</SheetTitle>
          <SheetDescription>
            What AdNest has stored, and what Google Ads reports right now.
          </SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6">
          {campaign ? (
            <DataState query={details} loadingRows={4}>
              {(data) => <Details details={data} />}
            </DataState>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
