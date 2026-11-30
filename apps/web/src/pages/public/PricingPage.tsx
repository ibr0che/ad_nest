import type { Capability, LimitKey, OperatingMode, PlanCatalog } from '@adnest/shared';
import { CheckIcon } from '@/components/icons';
import { Link } from 'react-router';
import { FEATURE_LABELS, RESERVED_LABELS } from '@/components/PlanUsageCard';
import { DataState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { usePlanCatalog } from '@/hooks/queries';
import { usePageTitle } from '@/hooks/usePageTitle';
import { formatMoney } from '@/lib/money';
import { SITE_NAME } from '@/lib/site';
import { cn } from '@/lib/utils';

const MODE_TEXT: Record<OperatingMode, { name: string; text: string }> = {
  advisor: {
    name: 'Advisor',
    text: 'AdNest analyses your account and tells you exactly what to change and why. You make the changes.',
  },
  copilot: {
    name: 'Copilot',
    text: 'AdNest prepares each change and checks it; you approve it, and AdNest applies it in Google Ads and confirms it.',
  },
  autopilot: {
    name: 'Autopilot',
    text: 'Everything in Copilot, and AdNest applies routine budget changes by itself within limits you set. Anything bigger still waits for you.',
  },
};

const count = new Intl.NumberFormat();

function limitLines(plan: PlanCatalog['plans'][number], currency: string): string[] {
  const n = (key: LimitKey, one: string, many: string) => {
    const value = plan.limits[key];
    if (value === null) return `Custom ${many}`;
    if (value === 0) return null;
    return `${count.format(value)} ${value === 1 ? one : many}`;
  };
  const spend = plan.limits.maxMonthlyAdSpend;
  const soon = (line: string | null, value: number | null) =>
    line && (value === null || value > 1) ? `${line} (one connected for now; more coming)` : line;
  return [
    // AdNest connects one Google Ads account and one store per business today; the plan's
    // higher allowance applies once several can be connected.
    soon(
      n('maxGoogleAdsAccounts', 'Google Ads account', 'Google Ads accounts'),
      plan.limits.maxGoogleAdsAccounts,
    ),
    soon(n('maxShopifyStores', 'Shopify store', 'Shopify stores'), plan.limits.maxShopifyStores),
    spend === null
      ? 'Custom ad spend'
      : `Up to ${formatMoney(spend, currency).replace(/\.00$/, '')} a month of ad spend`,
    n('maxAIUsage', 'AI request a month', 'AI requests a month'),
    n('maxCreativeGenerations', 'batch of ad ideas a month', 'batches of ad ideas a month'),
    n('maxLandingPageBuilds', 'landing page a month', 'landing pages a month'),
    n('maxTeamMembers', 'team member', 'team members'),
  ].filter((line): line is string => line !== null);
}

/** What a plan adds to the one before it, among the features AdNest has built. */
function newFeatures(
  plan: PlanCatalog['plans'][number],
  previous: PlanCatalog['plans'][number] | undefined,
) {
  const before = new Set<Capability>(previous?.capabilities ?? []);
  return plan.capabilities.filter((c) => !before.has(c) && FEATURE_LABELS[c]);
}

function PlanCard({
  plan,
  previous,
  currency,
}: {
  plan: PlanCatalog['plans'][number];
  previous: PlanCatalog['plans'][number] | undefined;
  currency: string;
}) {
  const later = plan.capabilities.filter(
    (c) => RESERVED_LABELS[c] && !(previous?.capabilities ?? []).includes(c),
  );
  const custom = plan.price_label === 'Custom';
  return (
    <section
      aria-labelledby={`plan-${plan.id}`}
      className={cn(
        'flex flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs',
        plan.highlight && 'border-primary ring-1 ring-primary',
      )}
    >
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <h2 id={`plan-${plan.id}`} className="text-lg font-semibold">
            {plan.name}
          </h2>
          {plan.highlight ? <Badge>Most popular</Badge> : null}
        </div>
        <p className="text-sm text-muted-foreground">“{plan.tagline}”</p>
        <p className="pt-2 text-2xl font-semibold tracking-tight">{plan.price_label}</p>
      </div>

      <div className="rounded-lg bg-muted px-3 py-2 text-sm">
        <span className="font-medium">{MODE_TEXT[plan.mode].name}.</span>{' '}
        {MODE_TEXT[plan.mode].text}
      </div>

      <ul className="space-y-1.5 text-sm">
        {limitLines(plan, currency).map((line) => (
          <li key={line} className="flex gap-2">
            <CheckIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            {line}
          </li>
        ))}
      </ul>

      <div className="space-y-1.5 text-sm">
        <p className="font-medium">
          {previous ? `Everything in ${previous.name}, plus` : 'Includes'}
        </p>
        <ul className="space-y-1.5">
          {newFeatures(plan, previous).map((c) => (
            <li key={c} className="flex gap-2">
              <CheckIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              {FEATURE_LABELS[c]}
            </li>
          ))}
        </ul>
        {later.length > 0 ? (
          <p className="pt-1 text-xs text-muted-foreground">
            Coming later: {later.map((c) => RESERVED_LABELS[c]).join(', ')}.
          </p>
        ) : null}
      </div>

      <div className="mt-auto pt-2">
        <Button asChild className="w-full" variant={plan.highlight ? 'default' : 'outline'}>
          <Link to={custom ? '/contact' : '/signup'}>
            {custom ? 'Contact us' : `Start with ${plan.name}`}
          </Link>
        </Button>
      </div>
    </section>
  );
}

/**
 * The plans, from the API's plan catalog (the same module every check uses), so this page
 * never disagrees with what the app allows. Prices are display prices; what is charged is
 * set in Stripe.
 */
export function PricingPage() {
  usePageTitle('Pricing');
  const catalog = usePlanCatalog();
  return (
    <article className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-8 sm:py-14">
      <div className="mb-8 max-w-3xl space-y-3">
        <h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">Pricing</h1>
        <p className="text-pretty text-muted-foreground">
          Every plan gets the same {SITE_NAME} analysis and the same quality of advice. Plans differ
          in how much {SITE_NAME} does for you, how many accounts it looks after and how much it can
          automate.
        </p>
      </div>
      <DataState query={catalog} loadingRows={4}>
        {(data) => (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {data.plans.map((plan, i) => (
              <PlanCard
                key={plan.id}
                plan={plan}
                previous={data.plans[i - 1]}
                currency={data.ad_spend_limit_currency}
              />
            ))}
          </div>
        )}
      </DataState>
      <p className="mt-8 text-sm text-muted-foreground">
        Already a customer? Change your plan in{' '}
        <Link className="font-medium underline underline-offset-4" to="/settings/plan">
          Settings
        </Link>
        . Prices are per business, before tax.
      </p>
    </article>
  );
}
