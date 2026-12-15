import { Navigate, useLocation } from 'react-router';
import { useCurrentUser } from '@/auth/AuthContext';
import { CampaignActions } from '@/components/CampaignActions';
import { PageHeader } from '@/components/PageHeader';
import { CampaignsPanel } from './CampaignsPage';

/**
 * The Campaigns page, in two tabs: the campaigns already in Google Ads, and what is awaiting
 * approval (`?view=waiting`: what is ready to approve, with Approve and Reject, and what needs
 * attention first). The month's totals are on the Overview, and
 * the products list is no longer shown (the API still keeps the products). Owners get the AI's
 * actions in the header: an analysis, planning a campaign, and landing pages.
 */
export function AdsAndProductsPage() {
  const { user } = useCurrentUser();
  return (
    <>
      <PageHeader
        title="Campaigns"
        actions={user.org_role === 'owner' ? <CampaignActions /> : undefined}
      />
      <CampaignsPanel />
    </>
  );
}

/**
 * The Approvals page is gone: changes are approved on the Campaigns page, in its "Awaiting
 * approval" tab. Old links (emails, Zapier) arrive there with the rest of their query.
 */
export function OldApprovalsRedirect() {
  const { search } = useLocation();
  const query = new URLSearchParams(search);
  query.set('view', 'waiting');
  return <Navigate to={`/app/campaigns?${query.toString()}`} replace />;
}
