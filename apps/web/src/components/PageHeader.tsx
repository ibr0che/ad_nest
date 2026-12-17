import type { ReactNode } from 'react';
import { NestMark } from '@/components/NestMark';
import { usePageTitle } from '@/hooks/usePageTitle';

export function PageHeader({
  title,
  actions,
  signature = false,
}: {
  title: string;
  actions?: ReactNode;
  /** AdNest's nest lines at the far edge: only on an area's first page (Overview, admin). */
  signature?: boolean;
}) {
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
      {signature ? (
        <div className="relative -mb-4 hidden h-24 w-56 shrink-0 overflow-hidden sm:block lg:w-80">
          <NestMark className="absolute -top-6 -right-12 h-44 w-auto" />
        </div>
      ) : null}
    </div>
  );
}
