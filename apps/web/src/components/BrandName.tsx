import { LiaKiwiBirdSolid } from 'react-icons/lia';
import { cn } from '@/lib/utils';

/**
 * AdNest's logo, shown before its name in the headers. Decorative: the name next to it says
 * what it is.
 */
export function BrandLogo({ className }: { className?: string }) {
  return <LiaKiwiBirdSolid aria-hidden className={cn('size-6 shrink-0', className)} />;
}

/**
 * AdNest's name as the headers show it: "Nest" in the brand indigo. Read aloud as
 * "AdNest" (no space between the two parts).
 */
export function BrandName() {
  return (
    <>
      Ad<span className="text-brand">Nest</span>
    </>
  );
}

/** The small "Beta" box shown beside the name while AdNest is in beta. */
export function BetaTag() {
  return (
    <span className="shrink-0 rounded border border-brand/50 px-1.5 py-0.5 text-[10px] leading-none font-medium tracking-wide text-brand uppercase">
      Beta
    </span>
  );
}
