import { Navigate, useLocation, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { CampaignsPanel } from './CampaignsPage';
import { createPath, CREATE_VIEWS, type CreateView } from './CreatePage';

/**
 * The Campaigns page: what is ready to approve (with Approve and Reject), what needs attention
 * first, and the campaigns already in Google Ads. The month's totals are on the Overview, and
 * the products list is no longer shown (the API still keeps the products). Ad ideas, landing
 * pages and planning a new campaign are on the Create page; the old addresses
 * (`?view=ideas|pages|plans`) go there.
 */
export function AdsAndProductsPage() {
  const [params] = useSearchParams();
  const asked = params.get('view');
  if (CREATE_VIEWS.includes(asked as CreateView)) {
    return <Navigate to={createPath(asked as CreateView)} replace />;
  }
  return (
    <>
      <PageHeader title="Campaigns" />
      <CampaignsPanel />
    </>
  );
}

/**
 * The Approvals page is gone: changes are approved on the Campaigns page. Old links (emails,
 * Zapier, a return from Stripe with `?billing=success`) arrive there with their query.
 */
export function OldApprovalsRedirect() {
  const { search } = useLocation();
  return <Navigate to={`/app/campaigns${search}`} replace />;
}
