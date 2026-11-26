import { useEffect, type ComponentType } from 'react';
import { LogOutIcon } from 'lucide-react';
import { Outlet } from 'react-router';
import { useAuth, useCurrentUser } from '@/auth/AuthContext';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Dock } from './glass/Dock';
import { GlassBackground } from './glass/GlassBackground';
import { ThemeToggle } from './ThemeToggle';

export type NavItem = {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /** Match the path exactly (for index routes). */
  end?: boolean;
};

function Brand({ badge }: { badge?: string }) {
  return (
    <div className="flex items-center gap-2 px-1">
      <span className="text-lg font-semibold tracking-tight">AdNest</span>
      {badge ? (
        <span className="rounded bg-primary px-1.5 py-0.5 text-xs font-medium text-primary-foreground">
          {badge}
        </span>
      ) : null}
    </div>
  );
}

function UserMenu() {
  const { signOut } = useAuth();
  const { user } = useCurrentUser();
  const name = user.full_name ?? user.email;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="max-w-48 gap-2 px-2" aria-label="Account menu">
          <span
            aria-hidden
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground uppercase"
          >
            {name.charAt(0)}
          </span>
          <span className="hidden truncate text-sm sm:inline">{name}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="flex flex-col gap-0.5">
          <span className="truncate font-medium">{name}</span>
          <span className="truncate text-xs font-normal text-muted-foreground">{user.email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void signOut()}>
          <LogOutIcon aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Glass dashboard shell shared by the customer and admin areas: a fixed sky/ocean backdrop,
 * a floating frosted top bar, a frosted "stage" panel for the page content, and a floating
 * dock nav that covers every breakpoint (so there is no separate mobile drawer).
 *
 * The shell fills the viewport and never scrolls itself — only the stage's own interior does.
 * That keeps the blurred panel's position fixed on screen, so its backdrop blur is computed
 * once rather than recomputed every frame as a large blurred surface moves past a busy
 * background (which is what was causing the scroll stutter). */
export function AppShell({ items, badge }: { items: NavItem[]; badge?: string }) {
  // Radix portals (dropdowns, dialogs, sheets, selects) render straight onto <body>, outside
  // this component's own DOM subtree, so a class on a wrapper div never reaches them. Toggling
  // the class on <body> instead means portaled content inherits the shell's theme too.
  useEffect(() => {
    document.body.classList.add('gd-shell');
    return () => document.body.classList.remove('gd-shell');
  }, []);

  return (
    <div className="relative flex h-svh flex-col items-center gap-4 overflow-hidden bg-transparent px-3 pt-4 pb-28 sm:px-6">
      <GlassBackground />
      <header
        className="z-20 flex min-h-16 w-full max-w-6xl shrink-0 items-center gap-3 rounded-full border px-3 py-2"
        style={{
          borderColor: 'var(--glass-rim-hi)',
          background: 'var(--glass-bar)',
          backdropFilter: 'blur(20px) saturate(1.3)',
          WebkitBackdropFilter: 'blur(20px) saturate(1.3)',
          boxShadow:
            'inset 0 1px 0 var(--glass-highlight), inset 0 -1px 0 var(--glass-rim-lo), 0 10px 30px -10px var(--glass-shadow)',
        }}
      >
        <Brand badge={badge} />
        <div className="ml-auto flex items-center gap-1">
          <ThemeToggle />
          <UserMenu />
        </div>
      </header>

      <main
        className="min-h-0 w-full max-w-6xl flex-1 overflow-y-auto rounded-[2rem] border px-4 py-6 sm:px-8 sm:py-8"
        style={{
          borderColor: 'var(--glass-rim-hi)',
          background: 'var(--glass-bar)',
          backdropFilter: 'blur(24px) saturate(1.3)',
          WebkitBackdropFilter: 'blur(24px) saturate(1.3)',
          boxShadow:
            'inset 0 1px 0 var(--glass-highlight), inset 0 -1px 0 var(--glass-rim-lo), 0 24px 60px -20px var(--glass-shadow)',
        }}
      >
        <Outlet />
      </main>
      <Dock items={items} />
    </div>
  );
}
