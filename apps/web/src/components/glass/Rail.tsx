import { NavLink } from 'react-router';
import type { NavItem } from '@/components/AppShell';
import { cn } from '@/lib/utils';

/**
 * The main navigation. A slim vertical rail on the left from `md` up, with room between the
 * items. Below that it is a tab bar along the bottom of the screen: the items share its width
 * evenly (and scroll sideways only if there are too many to fit), so there is no separate
 * mobile drawer.
 */
export function Rail({ items }: { items: NavItem[] }) {
  return (
    <nav
      aria-label="Main"
      className="flex min-w-0 flex-1 items-stretch gap-1 overflow-x-auto md:flex-none md:flex-col md:items-center md:gap-4 md:overflow-x-visible md:overflow-y-auto"
    >
      {items.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={({ isActive }) =>
            cn(
              'flex min-w-14 flex-1 flex-col items-center justify-center gap-1 rounded-2xl px-0.5 py-2 text-[10.5px] leading-none font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring md:w-[4.75rem] md:min-w-0 md:flex-none md:shrink-0 md:px-0.5 md:py-2 md:text-[10px]',
              isActive
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'text-foreground/70 hover:bg-foreground/10 hover:text-foreground',
            )
          }
        >
          <Icon className="size-5 shrink-0 md:size-[18px]" aria-hidden />
          {/* On phones a long label wraps onto a second line rather than being cut off. */}
          <span className="max-w-full text-center leading-tight md:truncate md:leading-none">
            {label}
          </span>
        </NavLink>
      ))}
    </nav>
  );
}
