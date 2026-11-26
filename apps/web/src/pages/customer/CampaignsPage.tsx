import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { MegaphoneIcon, MousePointerClick, TrendingUp, Zap } from 'lucide-react';
import { useForm, useWatch } from 'react-hook-form';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { SAMPLE_CAMPAIGN_SOURCE, type Campaign, type CreateApprovalInput } from '@adnest/shared';
import { CampaignDetailsSheet } from '@/components/CampaignDetailsSheet';
import { FormError, FormField } from '@/components/FormField';
import { Metric } from '@/components/glass/Metric';
import { PageHeader } from '@/components/PageHeader';
import { PAGE_SIZE, Pagination } from '@/components/Pagination';
import { DataState, EmptyState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useCampaigns, useCreateApproval } from '@/hooks/queries';
import { proposeChangeSchema, type ProposeChangeValues } from '@/lib/formSchemas';
import { CAMPAIGN_STATUS_LABELS, errorMessage } from '@/lib/format';
import { formatMoney, inputToMicros } from '@/lib/money';

const number = new Intl.NumberFormat();
/** The most rows the API returns at once. */
const ALL_LIMIT = 100;

/** Brings a form that opens below a long table into view. */
const reveal = (node: HTMLElement | null) => node?.scrollIntoView?.({ block: 'nearest' });

/** Any member can propose a change; nothing happens to the campaign until an owner approves. */
function ProposeChangeCard({ campaign, onDone }: { campaign: Campaign; onDone: () => void }) {
  const createApproval = useCreateApproval();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<ProposeChangeValues>({
    resolver: zodResolver(proposeChangeSchema),
    defaultValues: { change: 'budget', dailyBudget: '', note: '' },
  });
  const change = useWatch({ control: form.control, name: 'change' });
  const nextStatus = campaign.status === 'enabled' ? 'paused' : 'enabled';

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    const note = values.note ? { note: values.note } : {};
    const input: CreateApprovalInput =
      values.change === 'budget'
        ? {
            kind: 'campaign.set_daily_budget',
            campaign_id: campaign.id,
            daily_budget_micros: inputToMicros(values.dailyBudget) ?? 0,
            ...note,
          }
        : { kind: 'campaign.set_status', campaign_id: campaign.id, status: nextStatus, ...note };
    try {
      await createApproval.mutateAsync(input);
      toast.success('Sent for approval');
      onDone();
    } catch (error) {
      setFormError(errorMessage(error));
    }
  });

  return (
    <Card ref={reveal} className="mt-6 max-w-2xl">
      <CardHeader>
        <CardTitle>Propose a change to {campaign.name}</CardTitle>
        <CardDescription>
          Nothing changes until an owner of your organization approves it on the Approvals page.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">What should change?</legend>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                value="budget"
                autoFocus
                className="size-4 accent-primary"
                {...form.register('change')}
              />
              Change the daily budget
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                value="status"
                className="size-4 accent-primary"
                {...form.register('change')}
              />
              {nextStatus === 'paused' ? 'Pause this campaign' : 'Resume this campaign'}
            </label>
          </fieldset>
          {change === 'budget' ? (
            <div className="max-w-xs">
              <FormField
                label={`New daily budget (${campaign.currency})`}
                inputMode="decimal"
                autoComplete="off"
                error={form.formState.errors.dailyBudget?.message}
                {...form.register('dailyBudget')}
              />
            </div>
          ) : null}
          <FormField
            label="Note (optional)"
            autoComplete="off"
            error={form.formState.errors.note?.message}
            {...form.register('note')}
          />
          <FormError message={formError} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? 'Sending…' : 'Send for approval'}
            </Button>
            <Button type="button" variant="outline" onClick={onDone}>
              Cancel
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function CampaignsPage() {
  const [offset, setOffset] = useState(0);
  const [proposingId, setProposingId] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Campaign | null>(null);
  // One request feeds both the tiles and the table while every campaign fits in it. Only an
  // organization with more than that pages through the API, and its tiles then cover the
  // first hundred.
  const summary = useCampaigns({ limit: ALL_LIMIT, offset: 0 });
  const fitsInOne = !summary.data || summary.data.total <= ALL_LIMIT;
  const paged = useCampaigns({ limit: PAGE_SIZE, offset }, { enabled: !fitsInOne });
  const campaigns = fitsInOne ? summary : paged;
  const summaryCampaigns = summary.data?.data.filter((c) => c.status !== 'removed') ?? [];
  const totalSpend = summaryCampaigns.reduce((sum, c) => sum + c.spend_month_micros, 0);
  const totalClicks = summaryCampaigns.reduce((sum, c) => sum + c.clicks_month, 0);
  const currency = summaryCampaigns[0]?.currency ?? 'USD';

  return (
    <>
      <PageHeader title="Campaigns" description="Your advertising campaigns in one place." />
      {summary.data ? (
        <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Metric
            title="Total campaigns"
            icon={<MegaphoneIcon className="size-4" />}
            value={summaryCampaigns.length}
          />
          <Metric
            title="Running"
            icon={<Zap className="size-4" />}
            value={summaryCampaigns.filter((c) => c.status === 'enabled').length}
            tone="teal"
          />
          <Metric
            title="Spend this month"
            icon={<TrendingUp className="size-4" />}
            value={totalSpend}
            format={(n) => formatMoney(Math.round(n), currency)}
          />
          <Metric
            title="Clicks this month"
            icon={<MousePointerClick className="size-4" />}
            value={totalClicks}
          />
        </div>
      ) : null}
      <DataState query={campaigns}>
        {(page) => {
          const rows = fitsInOne ? page.data.slice(offset, offset + PAGE_SIZE) : page.data;
          // Looked up on every render, so the form always sees the campaign's current status.
          const proposing = page.data.find((campaign) => campaign.id === proposingId);
          return page.data.length === 0 ? (
            <EmptyState
              icon={<MegaphoneIcon className="size-8 text-muted-foreground" aria-hidden />}
              title="No campaigns yet"
              description="Connect your Google Ads account and sync it on the Connections page to see your campaigns here."
              action={
                <Button asChild variant="outline" size="sm">
                  <Link to="/app/connections">View connections</Link>
                </Button>
              }
            />
          ) : (
            <>
              <div className="rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Campaign</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Daily budget</TableHead>
                      <TableHead className="text-right">Spend this month</TableHead>
                      <TableHead className="text-right">Clicks</TableHead>
                      <TableHead className="text-right">Conversions</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((campaign) => (
                      <TableRow key={campaign.id}>
                        <TableCell className="font-medium">
                          {campaign.name}
                          {campaign.source === SAMPLE_CAMPAIGN_SOURCE ? (
                            <Badge variant="outline" className="ml-2">
                              Sample
                            </Badge>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <Badge variant={campaign.status === 'enabled' ? 'default' : 'secondary'}>
                            {CAMPAIGN_STATUS_LABELS[campaign.status]}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {campaign.daily_budget_micros === null
                            ? '—'
                            : formatMoney(campaign.daily_budget_micros, campaign.currency)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatMoney(campaign.spend_month_micros, campaign.currency)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {number.format(campaign.clicks_month)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {number.format(campaign.conversions_month)}
                        </TableCell>
                        <TableCell className="space-x-2 text-right whitespace-nowrap">
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`View details of ${campaign.name}`}
                            onClick={() => setViewing(campaign)}
                          >
                            Details
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={campaign.status === 'removed'}
                            aria-label={`Propose a change to ${campaign.name}`}
                            onClick={() => setProposingId(campaign.id)}
                          >
                            Propose change
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <Pagination offset={offset} total={page.total} onChange={setOffset} />
              {page.data.some((campaign) => campaign.source === SAMPLE_CAMPAIGN_SOURCE) ? (
                <p className="mt-3 text-sm text-muted-foreground">
                  Campaigns marked Sample are made-up examples, not real advertising.
                </p>
              ) : null}
              {proposing ? (
                // The key gives each campaign a fresh form.
                <ProposeChangeCard
                  key={proposing.id}
                  campaign={proposing}
                  onDone={() => setProposingId(null)}
                />
              ) : null}
            </>
          );
        }}
      </DataState>
      <CampaignDetailsSheet campaign={viewing} onClose={() => setViewing(null)} />
    </>
  );
}
