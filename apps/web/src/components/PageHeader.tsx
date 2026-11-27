import type { ReactNode } from 'react';
import { usePageTitle } from '@/hooks/usePageTitle';

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  usePageTitle(title);
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-3xl font-semibold tracking-tight text-balance">{title}</h1>
      </div>
      {actions}
    </div>
  );
}
