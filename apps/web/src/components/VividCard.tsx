import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';

/**
 * Card chrome shared by pages that want a livelier look: a colorful gradient top
 * bar plus a lift-and-glow on hover. Header/content layout stays with the caller.
 */
export function VividCard({
  gradientClassName,
  className,
  children,
}: {
  gradientClassName: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Card
      className={cn(
        'group relative overflow-hidden border-0 ring-1 ring-border transition-all duration-300 hover:-translate-y-1 hover:shadow-xl hover:ring-primary/40 motion-reduce:transform-none motion-reduce:transition-none',
        className,
      )}
    >
      <div className={cn('absolute inset-x-0 top-0 h-1.5', gradientClassName)} />
      {children}
    </Card>
  );
}

/** The round, tinted icon chip used inside a VividCard header. */
export function VividIcon({ icon, className }: { icon: ReactNode; className: string }) {
  return (
    <div
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-full transition-transform duration-300 group-hover:scale-110 motion-reduce:transform-none motion-reduce:transition-none',
        className,
      )}
    >
      {icon}
    </div>
  );
}
