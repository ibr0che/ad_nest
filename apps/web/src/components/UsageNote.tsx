import type { LimitKey } from '@adnest/shared';
import { useEntitlements } from '@/hooks/queries';
import { usageLevel } from '@/lib/plan';
import { cn } from '@/lib/utils';

const count = new Intl.NumberFormat();

/**
 * "8 of 10 ad idea batches used this period", from the API's own metering, with a warning
 * at 80%, 90% and at the limit, so nobody meets a sudden refusal. Shows nothing while the
 * plan is loading or when the limit is unlimited and nothing needs saying.
 */
export function UsageNote({
  limit: key,
  label,
  className,
}: {
  limit: Extract<LimitKey, 'maxAIUsage' | 'maxCreativeGenerations' | 'maxLandingPageBuilds'>;
  /** Plural, e.g. "ad idea batches". */
  label: string;
  className?: string;
}) {
  const plan = useEntitlements();
  if (!plan.data) return null;
  const used = plan.data.usage[key] ?? 0;
  const limit = plan.data.limits[key] ?? null;
  if (limit === null) return null;
  const level = usageLevel(used, limit);
  const left = Math.max(0, limit - used);

  return (
    <p
      className={cn(
        'text-sm',
        // Theme colours only: red near and at the limit, emphasis at 80%.
        level === 'full' || level === 'very_high'
          ? 'text-destructive'
          : level === 'high'
            ? 'font-medium text-foreground'
            : 'text-muted-foreground',
        className,
      )}
      role={level === 'ok' ? undefined : 'status'}
    >
      {count.format(used)} of {count.format(limit)} {label} used this period
      {level === 'full'
        ? '. None left until the period resets, or with a bigger plan.'
        : level === 'ok'
          ? '.'
          : ` · ${count.format(left)} left.`}
    </p>
  );
}
