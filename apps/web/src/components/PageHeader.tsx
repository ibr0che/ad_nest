import type { ReactNode } from 'react';
import { usePageTitle } from '@/hooks/usePageTitle';

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  usePageTitle(title);
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-3 border-b pb-5">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold text-balance sm:text-[1.75rem]">{title}</h1>
      </div>
      {actions}
    </div>
  );
}
