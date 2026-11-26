import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { MegaphoneIcon, MousePointerClick, TrendingUp, Zap } from 'lucide-react';
import { useForm, useWatch } from 'react-hook-form';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { SAMPLE_CAMPAIGN_SOURCE, type Campaign, type CreateApprovalInput } from '@adnest/shared';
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
import { errorMessage } from '@/lib/format';
import { formatMoney, inputToMicros } from '@/lib/money';

const STATUS_LABELS: Record<Campaign['status'], string> = {
  enabled: 'Running',
  paused: 'Paused',
  removed: 'Removed',
};

const number = new Intl.NumberFormat();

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
    <Card className="mt-6 max-w-2xl">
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
  const [proposing, setProposing] = useState<Campaign | null>(null);
  const campaigns = useCampaigns({ limit: PAGE_SIZE, offset });
  // A wider, unpaginated pull just for the summary tiles, so they reflect every campaign
  // rather than only whichever page the table happens to be showing.
  const summary = useCampaigns({ limit: 200, offset: 0 });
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
        {(page) =>
          page.data.length === 0 ? (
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
                      <TableHead className="text-right">Change</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {page.data.map((campaign) => (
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
                            {STATUS_LABELS[campaign.status]}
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
                        <TableCell className="text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={campaign.status === 'removed'}
                            aria-label={`Propose a change to ${campaign.name}`}
                            onClick={() => setProposing(campaign)}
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
                  onDone={() => setProposing(null)}
                />
              ) : null}
            </>
          )
        }
      </DataState>
    </>
  );
}
