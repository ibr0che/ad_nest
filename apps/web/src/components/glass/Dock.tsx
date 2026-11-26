import { NavLink } from 'react-router';
import type { NavItem } from '@/components/AppShell';
import { cn } from '@/lib/utils';

/** Floating glass pill nav. One component covers every breakpoint — labels hide below `sm`
 * and the bar scrolls horizontally if it doesn't fit, so there is no separate mobile drawer. */
export function Dock({ items }: { items: NavItem[] }) {
  return (
    <nav
      aria-label="Main"
      className={cn(
        'fixed inset-x-0 bottom-3 z-20 mx-auto flex w-fit max-w-[calc(100%-1.5rem)] items-center gap-1 overflow-x-auto rounded-full border px-2 py-2',
        'border-[color:var(--glass-rim-hi)] bg-[color:var(--glass-bar)] backdrop-blur-xl',
        'shadow-[inset_0_1px_0_var(--glass-highlight),inset_0_-1px_0_var(--glass-rim-lo),0_12px_32px_-10px_var(--glass-shadow)]',
      )}
      style={{ paddingBottom: 'calc(0.5rem + env(safe-area-inset-bottom, 0px))' }}
    >
      {items.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={({ isActive }) =>
            cn(
              'flex shrink-0 flex-col items-center gap-0.5 rounded-full px-3.5 py-2 text-[10px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:gap-2 sm:px-4 sm:text-xs',
              isActive
                ? 'bg-primary text-primary-foreground'
                : 'text-foreground/70 hover:bg-foreground/10 hover:text-foreground',
            )
          }
        >
          <Icon className="size-4 shrink-0" aria-hidden />
          <span className="whitespace-nowrap">{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
