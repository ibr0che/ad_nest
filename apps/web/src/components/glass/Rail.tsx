import { NavLink } from 'react-router';
import type { NavItem } from '@/components/AppShell';
import { cn } from '@/lib/utils';

/**
 * The main navigation. A slim vertical rail on the left from `md` up; below that it lies
 * along the bottom of the screen and scrolls sideways if the items do not fit, so there is
 * no separate mobile drawer.
 */
export function Rail({ items }: { items: NavItem[] }) {
  return (
    <nav
      aria-label="Main"
      className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto md:flex-col md:overflow-x-visible md:overflow-y-auto"
    >
      {items.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={({ isActive }) =>
            cn(
              'flex w-[4.75rem] shrink-0 flex-col items-center gap-1 rounded-2xl px-0.5 py-2 text-[10px] leading-none font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
              isActive
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'text-foreground/70 hover:bg-foreground/10 hover:text-foreground',
            )
          }
        >
          <Icon className="size-[18px] shrink-0" aria-hidden />
          <span className="max-w-full truncate">{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
