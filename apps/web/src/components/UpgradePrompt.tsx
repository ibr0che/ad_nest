import type { ReactNode } from 'react';
import type { Capability } from '@adnest/shared';
import { SparklesIcon } from '@/components/icons';
import { Link, useLocation } from 'react-router';
import { useCurrentUser } from '@/auth/AuthContext';
import { Button } from '@/components/ui/button';
import { usePlanCatalog } from '@/hooks/queries';
import { lowestPlanWith, upgradeHref } from '@/lib/plan';
import { cn } from '@/lib/utils';

/**
 * A contextual note where a feature is not in the organization's plan: what it would do,
 * which plan has it, and an Upgrade link that returns here after paying. Shown in place of
 * the feature's button, never as a popup. Owners get the link; members are told to ask
 * one. The API refuses the feature either way.
 */
export function UpgradePrompt({
  capabilities,
  children,
  className,
  compact = false,
}: {
  capabilities: readonly Capability[];
  /** What the feature does for them, in a sentence. */
  children: ReactNode;
  className?: string;
  /** One line, for inside a list. */
  compact?: boolean;
}) {
  const { user } = useCurrentUser();
  const location = useLocation();
  const catalog = usePlanCatalog();
  const plan = lowestPlanWith(catalog.data, capabilities);
  const isOwner = user.org_role === 'owner';
  const returnTo = `${location.pathname}${location.search}`;

  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-dashed px-3 py-2 text-sm',
        className,
      )}
    >
      <SparklesIcon className="size-4 shrink-0 text-primary" aria-hidden />
      <p className="min-w-0 flex-1 basis-56">
        <span className="font-medium">
          {plan ? `Available on ${plan.name}.` : 'Not in your plan.'}
        </span>{' '}
        {compact ? null : <span className="text-muted-foreground">{children}</span>}
      </p>
      {plan && isOwner ? (
        <Button asChild size="sm" variant="outline">
          <Link to={upgradeHref(plan.id, returnTo)}>Upgrade to {plan.name}</Link>
        </Button>
      ) : plan ? (
        <span className="text-muted-foreground">Ask an owner to upgrade.</span>
      ) : null}
    </div>
  );
}
