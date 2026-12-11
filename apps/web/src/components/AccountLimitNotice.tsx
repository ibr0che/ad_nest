import type { LimitKey } from '@adnest/shared';
import { useEntitlements } from '@/hooks/queries';

const count = new Intl.NumberFormat();

/**
 * Shown instead of a Connect button when the organization may have no more of something,
 * before any connection starts: what is used of the limit. It names no plan and offers no
 * upgrade (customers are not shown plans). The API refuses to start a connection over the
 * limit either way, so nothing is ever half connected.
 */
export function AccountLimitNotice({
  limit: key,
  label,
}: {
  limit: Extract<LimitKey, 'maxGoogleAdsAccounts' | 'maxShopifyStores' | 'maxTeamMembers'>;
  /** Plural, e.g. "Google Ads accounts". */
  label: string;
}) {
  const plan = useEntitlements();
  if (!plan.data) return null;
  const used = plan.data.usage[key] ?? 0;
  const limit = plan.data.limits[key] ?? null;
  if (limit === null || used < limit) return null;

  return (
    <div className="space-y-2 rounded-lg border border-dashed p-3 text-sm" role="status">
      <p>
        <span className="font-medium">{label}:</span> {count.format(used)} of {count.format(limit)}.
      </p>
      <p className="text-muted-foreground">
        {plan.data.active
          ? 'Your organization cannot add another one. Nothing you already have is affected.'
          : 'Your organization’s access is paused, so nothing new can be connected. What is connected stays connected.'}
      </p>
    </div>
  );
}
