import type { ReactNode } from 'react';
import { ChevronDownIcon } from '@/components/icons';

/**
 * A small "Learn more" fold for the detail behind a setting. Native `<details>`: the text
 * stays in the page (search, screen readers' browse mode), only hidden until opened.
 */
export function MoreInfo({
  label = 'Learn more',
  children,
}: {
  label?: string;
  children: ReactNode;
}) {
  return (
    <details className="group/more text-sm">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-[2px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        {label}
        <ChevronDownIcon
          aria-hidden
          className="size-3.5 transition-transform group-open/more:rotate-180"
        />
      </summary>
      <div className="mt-2 space-y-2 text-muted-foreground">{children}</div>
    </details>
  );
}

/**
 * A folded part of a form: a bar with a title that shows or hides what is under it. Unlike
 * CollapsibleSection, the fields stay mounted while it is closed, so a form keeps their values.
 * Pass `open` and `onToggle` to control it (for example, to open it on a validation error).
 */
export function FoldSection({
  title,
  count,
  open,
  onToggle,
  children,
}: {
  title: string;
  /** A short tag beside the title, such as "2 on", so a closed section still says something. */
  count?: string;
  open?: boolean;
  onToggle?: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <details
      className="group/fold rounded-lg border"
      open={open}
      onToggle={onToggle ? (event) => onToggle(event.currentTarget.open) : undefined}
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-sm font-medium outline-none hover:bg-foreground/5 focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        {title}
        {count ? (
          <span className="rounded-md border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">
            {count}
          </span>
        ) : null}
        <ChevronDownIcon
          aria-hidden
          className="ml-auto size-4 text-muted-foreground transition-transform group-open/fold:rotate-180"
        />
      </summary>
      <div className="space-y-3 border-t p-3">{children}</div>
    </details>
  );
}

/** A setting on one line: its name (and an optional short line) on the left, a switch on the right. */
export function SwitchRow({
  label,
  hint,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  /** The Switch itself. */
  children: ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 py-1 text-sm">
      <span className="min-w-0">
        <span className="block font-medium">{label}</span>
        {hint ? <span className="block text-muted-foreground">{hint}</span> : null}
      </span>
      {children}
    </label>
  );
}
