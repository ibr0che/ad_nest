import { Outlet } from 'react-router';
import { ThemeToggle } from '@/components/ThemeToggle';

/** Centered card layout for login, magic-link callback and password pages. */
export function PublicLayout() {
  return (
    <div className="flex min-h-svh flex-col bg-muted/40">
      <header className="flex items-center justify-between px-4 py-3 sm:px-6">
        <span className="text-lg font-semibold tracking-tight">AdNest</span>
        <ThemeToggle />
      </header>
      <main className="flex flex-1 items-center justify-center px-4 py-8">
        <div className="w-full max-w-sm">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
