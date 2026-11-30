import { useId, type ReactNode } from 'react';
import { ChevronDownIcon } from '@/components/icons';
import { cn } from '@/lib/utils';

/**
 * A section whose heading is a bar that shows or hides what is under it. The parent holds
 * whether it is open, because a page may lay itself out differently around a closed one.
 */
export function CollapsibleSection({
  title,
  count,
  open,
  onOpenChange,
  className,
  children,
}: {
  title: string;
  /** Shown beside the title, so a closed section still says how much is in it. */
  count?: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-title`} className={className}>
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-content`}
          onClick={() => onOpenChange(!open)}
          className="flex w-full items-center gap-2 rounded-2xl border bg-card px-4 py-3 text-left shadow-xs transition-colors outline-none hover:bg-foreground/5 focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <span id={`${id}-title`} className="text-base font-medium">
            {title}
          </span>
          {count !== undefined ? (
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground tabular-nums">
              {count}
            </span>
          ) : null}
          <span className="ml-auto text-xs text-muted-foreground">{open ? 'Hide' : 'Show'}</span>
          <ChevronDownIcon
            aria-hidden
            className={cn(
              'size-4 text-muted-foreground transition-transform',
              open && 'rotate-180',
            )}
          />
        </button>
      </h2>
      {open ? (
        <div id={`${id}-content`} className="mt-3">
          {children}
        </div>
      ) : null}
    </section>
  );
}
