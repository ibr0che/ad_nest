import { Link, useNavigation } from 'react-router';
import { cn } from '@/lib/utils';

/**
 * A page's own views, as ordinary links (each view has its own address, so it opens in a new
 * tab and Back works). Looks like the tabs elsewhere: the chosen view on a card in cobalt.
 * A view being opened is shown as chosen at once, while its code or data is still on the way.
 */
export function LocalNav({
  label,
  items,
  className,
}: {
  /** The navigation's accessible name, such as "Overview views". */
  label: string;
  items: { to: string; label: string; current: boolean }[];
  className?: string;
}) {
  const navigation = useNavigation();
  const opening = navigation.location
    ? navigation.location.pathname + navigation.location.search
    : null;
  return (
    <nav aria-label={label} className={cn('max-w-full overflow-x-auto', className)}>
      <ul className="inline-flex h-10 items-center gap-1 rounded-lg bg-secondary p-1">
        {items.map((item) => {
          const chosen = opening ? opening === item.to : item.current;
          return (
            <li key={item.to} className="h-full">
              <Link
                to={item.to}
                aria-current={item.current ? 'page' : undefined}
                className={cn(
                  'press inline-flex h-full items-center rounded-md border px-3 text-sm font-medium whitespace-nowrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                  chosen
                    ? 'border-border bg-card text-brand'
                    : 'border-transparent text-foreground/75 hover:text-foreground',
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
