import type { LimitKey } from '@adnest/shared';
import { Link, useLocation } from 'react-router';
import { useCurrentUser } from '@/auth/AuthContext';
import { Button } from '@/components/ui/button';
import { useEntitlements, usePlanCatalog } from '@/hooks/queries';
import { upgradeHref } from '@/lib/plan';

const count = new Intl.NumberFormat();

/**
 * Shown instead of a Connect button when the plan allows no more of something, before any
 * connection starts: the current plan, what is used of the limit, and the cheapest plan
 * that allows more. The API refuses to start a connection over the limit either way, so
 * nothing is ever half connected.
 */
export function AccountLimitNotice({
  limit: key,
  label,
}: {
  limit: Extract<LimitKey, 'maxGoogleAdsAccounts' | 'maxShopifyStores' | 'maxTeamMembers'>;
  /** Plural, e.g. "Google Ads accounts". */
  label: string;
}) {
  const { user } = useCurrentUser();
  const location = useLocation();
  const plan = useEntitlements();
  const catalog = usePlanCatalog();
  if (!plan.data) return null;
  const used = plan.data.usage[key] ?? 0;
  const limit = plan.data.limits[key] ?? null;
  if (limit === null || used < limit) return null;
  const bigger = catalog.data?.plans.find((p) => {
    const value = p.limits[key];
    return value === null || value > limit;
  });

  return (
    <div className="space-y-2 rounded-lg border border-dashed p-3 text-sm" role="status">
      <p>
        <span className="font-medium">Current plan: {plan.data.plan_name}.</span> {label}:{' '}
        {count.format(used)} of {count.format(limit)}.
      </p>
      <p className="text-muted-foreground">
        {plan.data.active
          ? 'Your plan does not allow another one. Nothing you already have is affected.'
          : 'Your subscription is not active, so nothing new can be connected. What is connected stays connected.'}
      </p>
      {bigger && user.org_role === 'owner' ? (
        <Button asChild size="sm" variant="outline">
          <Link to={upgradeHref(bigger.id, `${location.pathname}${location.search}`)}>
            Upgrade to {bigger.name}
          </Link>
        </Button>
      ) : null}
    </div>
  );
}
