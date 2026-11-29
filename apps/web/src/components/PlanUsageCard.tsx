import type { Capability, Entitlements, LimitKey, SubscriptionStatus } from '@adnest/shared';
import { DataState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useState } from 'react';
import { useCurrentUser } from '@/auth/AuthContext';
import { Button } from '@/components/ui/button';
import {
  useBillingStatus,
  useEntitlements,
  useOpenBillingPortal,
  useStartCheckout,
} from '@/hooks/queries';
import { errorMessage } from '@/lib/format';
import { isAppPath, usageLevel } from '@/lib/plan';
import { formatMoney } from '@/lib/money';
import { SUPPORT_EMAIL } from '@/lib/site';
import { cn } from 'cn';

/**
 * Features AdNest has today, in the words the card uses. A capability that maps to null is
 * reserved for a feature not built yet (Autopilot, Merchant Center, API access...) and is
 * not shown, so nobody is told they have something that does not exist.
 */
export const FEATURE_LABELS: Readonly<Record<Capability, string | null>> = {
  AI_ADVISOR: 'AI advisor',
  CAMPAIGN_PLANNING: 'Campaign planning',
  GOOGLE_ADS_ANALYSIS: 'Account audit',
  SHOPIFY_INTELLIGENCE: 'Business summary from Shopify',
  RECOMMENDATIONS: 'Things that need your attention',
  GOOGLE_ADS_WRITE: 'Applying approved changes in Google Ads',
  SEARCH_TERM_OPTIMIZATION: 'Adding keywords and negatives',
  CREATIVE_STUDIO: 'Ad ideas',
  CAMPAIGN_CREATION: 'Creating campaigns in Google Ads',
  LANDING_PAGE_BUILDER: 'Landing pages',
  AUTOPILOT: 'Autopilot: routine budget changes within your limits',
  COPILOT: null,
  MERCHANT_CENTER: null,
  SHOPIFY_INTELLIGENCE_ADVANCED: null,
  ADVANCED_AUTOMATION: null,
  MULTI_STORE: null,
  ADVANCED_REPORTING: null,
  TEAM_ACCESS: null,
  PORTFOLIO_DASHBOARD: null,
  MULTI_ACCOUNT: null,
  BULK_ACTIONS: null,
  API_ACCESS: null,
};

/**
 * Names for capabilities reserved for features AdNest has not built yet, for the pricing
 * page's "coming later" list. Copilot is not listed: it is the way of working that
 * applying approved changes gives, not a feature of its own.
 */
export const RESERVED_LABELS: Readonly<Partial<Record<Capability, string>>> = {
  MERCHANT_CENTER: 'Merchant Center',
  SHOPIFY_INTELLIGENCE_ADVANCED: 'Deeper Shopify insights',
  ADVANCED_AUTOMATION: 'Custom automation rules',
  MULTI_STORE: 'Several stores and ad accounts',
  ADVANCED_REPORTING: 'Advanced reporting',
  TEAM_ACCESS: 'Team roles',
  PORTFOLIO_DASHBOARD: 'Portfolio dashboard',
  MULTI_ACCOUNT: 'Managing many businesses',
  BULK_ACTIONS: 'Bulk actions',
  API_ACCESS: 'API access',
};

const STATUS_LABELS: Record<SubscriptionStatus, string> = {
  trialing: 'Trial',
  active: 'Active',
  past_due: 'Payment overdue',
  canceled: 'Cancelled',
  suspended: 'Suspended',
};

type MeterKey = Exclude<LimitKey, 'maxMonthlyAdSpend'>;

const OVER_LIMIT_NAMES: Partial<Record<LimitKey, string>> = {
  maxGoogleAdsAccounts: 'Google Ads accounts',
  maxShopifyStores: 'Shopify stores',
  maxTeamMembers: 'team members',
};

const PERIOD_METERS: ReadonlyArray<{ key: MeterKey; label: string }> = [
  { key: 'maxAIUsage', label: 'AI requests' },
  { key: 'maxCreativeGenerations', label: 'Ad idea batches' },
  { key: 'maxLandingPageBuilds', label: 'Landing page builds' },
];

const ACCOUNT_METERS: ReadonlyArray<{ key: MeterKey; label: string }> = [
  { key: 'maxGoogleAdsAccounts', label: 'Google Ads accounts' },
  { key: 'maxShopifyStores', label: 'Shopify stores' },
  { key: 'maxTeamMembers', label: 'Team members' },
];

const count = new Intl.NumberFormat();
// Usage periods start and end at midnight UTC, so dates are shown in UTC.
const utcDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

function formatUtcDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : utcDate.format(date);
}

/** "growth" → "Growth". Only for a scheduled plan, which the API names by id. */
function planLabel(id: string): string {
  return id.charAt(0).toUpperCase() + id.slice(1);
}

function Meter({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const level = limit !== null && limit > 0 ? usageLevel(used, limit) : 'ok';
  const reached = level === 'full';
  // Warned at 80% and 90% before the limit, from the API's own counts.
  const warning = level === 'very_high' ? ' · 90% used' : level === 'high' ? ' · 80% used' : '';
  let figure: string;
  if (limit === null) figure = `${count.format(used)} · no limit`;
  else if (limit === 0) figure = 'Not in your plan';
  else figure = `${count.format(used)} of ${count.format(limit)}`;

  return (
    <li className="space-y-1.5 py-2">
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span
          className={cn(
            'font-medium tabular-nums',
            (reached || level === 'very_high') && 'text-destructive',
          )}
        >
          {figure}
          {warning}
        </span>
      </div>
      {limit !== null && limit > 0 ? (
        <div
          role="meter"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={limit}
          aria-valuenow={Math.min(used, limit)}
          className="h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <div
            className={cn(
              'h-full rounded-full',
              reached || level === 'very_high' ? 'bg-destructive' : 'bg-primary',
            )}
            style={{ width: `${Math.min(100, (used / limit) * 100)}%` }}
          />
        </div>
      ) : null}
    </li>
  );
}

/** What the subscription's state means for the organization, when it needs saying. */
function statusNote(plan: Entitlements): string | null {
  if (!plan.active) {
    return 'Your subscription is not active, so the features that depend on your plan are switched off. Your data is still here.';
  }
  if (plan.status === 'past_due') return 'A payment is overdue. Your plan still applies for now.';
  if (plan.status === 'canceled') {
    return 'Your subscription is cancelled. Your plan applies until the end of the current period.';
  }
  return null;
}

function PlanUsage({ plan }: { plan: Entitlements }) {
  const note = statusNote(plan);
  const built = (Object.keys(FEATURE_LABELS) as Capability[]).filter(
    (c) => FEATURE_LABELS[c] !== null,
  );
  const included = built.filter((c) => plan.capabilities.includes(c));
  const missing = built.filter((c) => !plan.capabilities.includes(c));
  const usage = (key: MeterKey) => plan.usage[key] ?? 0;
  const limit = (key: LimitKey) => plan.limits[key] ?? null;
  const spendLimit = limit('maxMonthlyAdSpend');

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-lg font-semibold">{plan.plan_name}</span>
          {plan.status ? (
            <Badge variant={plan.active ? 'secondary' : 'destructive'}>
              {STATUS_LABELS[plan.status]}
            </Badge>
          ) : null}
        </div>
        {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
        {plan.over_limit.length > 0 ? (
          <p className="text-sm text-destructive" role="status">
            Your organization has more{' '}
            {plan.over_limit.map((k) => OVER_LIMIT_NAMES[k]).join(' and ')} than your plan allows.
            Nothing was removed, but adding more is refused until you are within the limit
            {plan.over_limit.includes('maxTeamMembers')
              ? ': an owner can remove team members in the Team card.'
              : '.'}
          </p>
        ) : null}
        {plan.scheduled_change ? (
          <p className="text-sm text-muted-foreground">
            Changes to {planLabel(plan.scheduled_change.plan)} on{' '}
            {formatUtcDate(plan.scheduled_change.effective_at)}.
          </p>
        ) : null}
      </div>

      <section className="space-y-1">
        <h3 className="text-sm font-medium">
          This period{' '}
          <span className="font-normal text-muted-foreground">
            · resets {formatUtcDate(plan.usage_period.end)}
          </span>
        </h3>
        <ul className="divide-y">
          {PERIOD_METERS.map(({ key, label }) => (
            <Meter key={key} label={label} used={usage(key)} limit={limit(key)} />
          ))}
        </ul>
      </section>

      <section className="space-y-1">
        <h3 className="text-sm font-medium">Accounts and team</h3>
        <ul className="divide-y">
          {ACCOUNT_METERS.map(({ key, label }) => (
            <Meter key={key} label={label} used={usage(key)} limit={limit(key)} />
          ))}
          <li className="flex items-baseline justify-between gap-4 py-2 text-sm">
            <span className="text-muted-foreground">Monthly ad spend covered</span>
            <span className="font-medium">
              {spendLimit === null
                ? 'No set limit'
                : spendLimit === 0
                  ? 'Not in your plan'
                  : `Up to ${formatMoney(spendLimit, plan.ad_spend_limit_currency)}`}
            </span>
          </li>
          {plan.ad_spend.micros !== null && plan.ad_spend.currency ? (
            <li className="space-y-1 py-2 text-sm">
              <div className="flex items-baseline justify-between gap-4">
                <span className="text-muted-foreground">Ad spend this period</span>
                <span className={cn('font-medium', plan.ad_spend.over_plan && 'text-destructive')}>
                  {formatMoney(plan.ad_spend.micros, plan.ad_spend.currency)}
                </span>
              </div>
              {plan.ad_spend.over_plan ? (
                <p className="text-destructive">
                  More than your plan covers. Your ads keep running: AdNest never pauses them for
                  this.
                </p>
              ) : plan.ad_spend.over_plan === null ? (
                <p className="text-muted-foreground">
                  Your ad account uses another currency, so it is not compared with the plan.
                </p>
              ) : null}
            </li>
          ) : null}
        </ul>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-medium">Included</h3>
        {included.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5">
            {included.map((c) => (
              <li key={c}>
                <Badge variant="secondary">{FEATURE_LABELS[c]}</Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing at the moment.</p>
        )}
      </section>

      {missing.length > 0 ? (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Not in your plan</h3>
          <ul className="flex flex-wrap gap-1.5">
            {missing.map((c) => (
              <li key={c}>
                <Badge variant="outline" className="text-muted-foreground">
                  {FEATURE_LABELS[c]}
                </Badge>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <BillingActions currentPlan={plan.plan} />
    </div>
  );
}

/** How to change plan: someone to write to, when online billing is not available. */
function ContactLine() {
  return (
    <p className="text-sm text-muted-foreground">
      To change your plan,{' '}
      {SUPPORT_EMAIL ? (
        <>
          write to{' '}
          <a className="underline underline-offset-4" href={`mailto:${SUPPORT_EMAIL}`}>
            {SUPPORT_EMAIL}
          </a>
          .
        </>
      ) : (
        'contact AdNest.'
      )}
    </p>
  );
}

/**
 * Buying or managing the plan through Stripe, for owners. Returning from Stripe with
 * "?billing=success" changes nothing by itself: the plan changes when Stripe tells the API.
 */
function BillingActions({ currentPlan }: { currentPlan: Entitlements['plan'] }) {
  const { user } = useCurrentUser();
  const billing = useBillingStatus();
  const checkout = useStartCheckout();
  const portal = useOpenBillingPortal();
  const [error, setError] = useState<string | null>(null);
  const [wanted] = useState(() => {
    if (typeof window === 'undefined') return { plan: null, returnTo: undefined };
    const query = new URLSearchParams(window.location.search);
    const returnTo = query.get('return') ?? undefined;
    return {
      plan: query.get('upgrade'),
      returnTo: returnTo && isAppPath(returnTo) ? returnTo : undefined,
    };
  });
  const [returned] = useState(() =>
    typeof window === 'undefined'
      ? null
      : new URLSearchParams(window.location.search).get('billing'),
  );
  const isOwner = user.org_role === 'owner';
  const status = billing.data;
  if (!status?.enabled || !isOwner) return <ContactLine />;
  const busy = checkout.isPending || portal.isPending;

  async function go(start: () => Promise<{ url: string }>) {
    setError(null);
    try {
      const { url } = await start();
      window.location.assign(url);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium">Billing</h3>
      {returned === 'success' ? (
        <p className="text-sm text-muted-foreground" role="status">
          Thank you. Your plan updates here as soon as Stripe confirms the payment.
        </p>
      ) : null}
      {status.has_subscription ? null : status.plans.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {status.plans.map((plan) => (
            <Button
              key={plan}
              size="sm"
              // The plan an Upgrade link asked for stands out.
              variant={plan === (wanted.plan ?? currentPlan) ? 'default' : 'outline'}
              disabled={busy}
              onClick={() =>
                void go(() => checkout.mutateAsync({ plan, returnTo: wanted.returnTo }))
              }
            >
              Subscribe to {planLabel(plan)}
            </Button>
          ))}
        </div>
      ) : (
        <ContactLine />
      )}
      {status.can_manage ? (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void go(() => portal.mutateAsync())}
        >
          Manage billing
        </Button>
      ) : null}
      {status.has_subscription ? (
        <p className="text-sm text-muted-foreground">
          Change plan, update your card or cancel in Manage billing.
        </p>
      ) : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </section>
  );
}

/**
 * The organization's plan and how much of it is used, as the API works it out. Shown to
 * every member; nothing here is sent back or trusted: the API checks the plan itself.
 */
export function PlanUsageCard() {
  const plan = useEntitlements();
  return (
    <Card id="plan" className="scroll-mt-4">
      <CardHeader>
        <CardTitle>Plan & usage</CardTitle>
      </CardHeader>
      <CardContent>
        <DataState query={plan} loadingRows={3}>
          {(data) => <PlanUsage plan={data} />}
        </DataState>
      </CardContent>
    </Card>
  );
}
