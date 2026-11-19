import { Link } from 'react-router';
import { MegaphoneIcon } from 'lucide-react';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

/** What the campaign list will show for each campaign once there is data. */
export const CAMPAIGN_DETAILS = [
  { label: 'Status', description: 'Whether the campaign is running, paused or ended.' },
  { label: 'Budget', description: 'What the campaign is allowed to spend.' },
  { label: 'Spend', description: 'What it has spent so far this month.' },
  { label: 'Results', description: 'Clicks and conversions it has brought in.' },
];

/** Placeholder: there are no campaigns until an ad account can be connected. */
export function CampaignsPage() {
  return (
    <>
      <PageHeader title="Campaigns" description="Your advertising campaigns in one place." />
      <div className="grid max-w-2xl gap-4">
        <EmptyState
          icon={<MegaphoneIcon className="size-8 text-muted-foreground" aria-hidden />}
          title="No campaigns yet"
          description="Campaigns appear here once an ad account is connected. Connecting accounts is not available yet."
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/app/connections">View connections</Link>
            </Button>
          }
        />
        <Card>
          <CardHeader>
            <CardTitle>What you will see here</CardTitle>
            <CardDescription>Coming soon. For each campaign:</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="divide-y">
              {CAMPAIGN_DETAILS.map(({ label, description }) => (
                <div key={label} className="flex flex-wrap gap-x-4 gap-y-1 py-2 text-sm">
                  <dt className="w-20 shrink-0 font-medium">{label}</dt>
                  <dd className="min-w-0 flex-1 text-muted-foreground">{description}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
