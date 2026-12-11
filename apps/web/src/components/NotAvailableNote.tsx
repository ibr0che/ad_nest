import type { ReactNode } from 'react';
import { SparklesIcon } from '@/components/icons';
import { cn } from '@/lib/utils';

/**
 * A plain note where a feature is not switched on for the organization: shown in place of the
 * feature's button, never as a popup. Customers are not shown plans, prices or upgrades
 * (the owner, 2026-12-10), so it names no plan. The API refuses the feature either way.
 */
export function NotAvailableNote({
  children,
  className,
  compact = false,
}: {
  /** What the feature does for them, in a sentence. */
  children: ReactNode;
  className?: string;
  /** One line, for inside a list. */
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-dashed px-3 py-2 text-sm',
        className,
      )}
    >
      <SparklesIcon className="size-4 shrink-0 text-primary" aria-hidden />
      <p className="min-w-0 flex-1 basis-56">
        <span className="font-medium">Not available for your organization.</span>{' '}
        {compact ? null : <span className="text-muted-foreground">{children}</span>}
      </p>
    </div>
  );
}
