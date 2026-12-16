import type { ReactNode } from 'react';
import { usePageTitle } from '@/hooks/usePageTitle';

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  usePageTitle(title);
  return (
    // Neo Swiss: the title stands on a heavy black rule.
    <div className="mb-8 flex flex-wrap items-end justify-between gap-3 border-b-2 border-foreground pb-4">
      <div className="min-w-0">
        <h1 className="text-3xl font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
          {title}
        </h1>
      </div>
      {actions}
    </div>
  );
}
