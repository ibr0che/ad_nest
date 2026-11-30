import { SettingsIcon } from '@/components/icons';
import { NavLink } from 'react-router';
import type { NavItem } from '@/components/AppShell';
import { cn } from '@/lib/utils';

/** Where the Settings button goes: Settings' own page, outside the app frame. */
export const SETTINGS_PATH = '/settings';

const ITEM_STATE = ({ isActive }: { isActive: boolean }) =>
  isActive
    ? 'bg-primary text-primary-foreground shadow-sm'
    : 'text-foreground/70 hover:bg-foreground/10 hover:text-foreground';

/**
 * The main navigation. A slim vertical rail on the left from `md` up, with room between the
 * items. Below that it is a tab bar along the bottom of the screen: the items share its width
 * equally, but none narrower than its longest word, so no label runs into the next (they
 * scroll sideways only if there are too many to fit); there is no separate mobile drawer.
 * Settings sits apart at the end, as an icon only: at the bottom of the rail, at the right
 * end of the tab bar.
 */
export function Rail({ items }: { items: NavItem[] }) {
  return (
    <nav
      aria-label="Main"
      className="flex min-w-0 flex-1 items-stretch gap-0.5 overflow-x-auto md:flex-col md:items-center md:gap-4 md:self-stretch md:overflow-x-visible md:overflow-y-auto"
    >
      {items.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={(state) =>
            cn(
              'flex min-w-min flex-1 flex-col items-center justify-center gap-1 rounded-2xl px-0 py-2 text-[10px] leading-none font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring md:w-[4.75rem] md:min-w-0 md:flex-none md:shrink-0 md:px-0.5 md:py-2 md:text-[10px]',
              ITEM_STATE(state),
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
      <NavLink
        to={SETTINGS_PATH}
        aria-label="Settings"
        title="Settings"
        className={(state) =>
          cn(
            'flex shrink-0 items-center justify-center rounded-2xl px-2 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring md:mt-auto md:size-11 md:px-0',
            ITEM_STATE(state),
          )
        }
      >
        <SettingsIcon className="size-5 shrink-0" aria-hidden />
      </NavLink>
    </nav>
  );
}
