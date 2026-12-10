import type { ReactNode } from 'react';
import { BrandLogo } from '@/components/BrandName';

/** What the owner asked: the only bubble in the AI chat's conversation. */
export function Asked({ children }: { children: ReactNode }) {
  return (
    <p className="ml-auto w-fit max-w-[85%] rounded-3xl rounded-br-lg bg-primary px-4 py-2 text-sm whitespace-pre-line text-primary-foreground">
      {children}
    </p>
  );
}

/** AdNest's logo in a small circle, beside everything the AI says. */
export function AiMark() {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-full border bg-card">
      <BrandLogo className="icon size-5" />
    </span>
  );
}

/** What the AI said: plain text across the column, with when and which model underneath. */
export function Answer({ children, meta }: { children: ReactNode; meta: ReactNode }) {
  return (
    <div className="flex gap-3">
      <AiMark />
      <div className="min-w-0 flex-1 space-y-3 pt-1 text-sm leading-relaxed">
        {children}
        <p className="text-xs text-muted-foreground">{meta}</p>
      </div>
    </div>
  );
}
