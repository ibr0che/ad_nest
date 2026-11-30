import { CheckIcon, MonitorIcon, MoonIcon, SunIcon } from 'lucide-react';
import { COLOR_THEMES, useTheme, type ColorTheme } from '@/components/theme-provider';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

export const THEME_OPTIONS = [
  { value: 'light', label: 'Light', icon: SunIcon },
  { value: 'dark', label: 'Dark', icon: MoonIcon },
  { value: 'system', label: 'System', icon: MonitorIcon },
] as const;

/**
 * Three dots in a theme's own colours: its page, its main colour and its highlight. The
 * wrapper names the theme, so the dots take that theme's colours whatever the page is using
 * (see the `[data-theme]` rules in index.css).
 */
export function ThemeSwatch({ theme, className }: { theme: ColorTheme; className?: string }) {
  return (
    <span
      data-slot="theme-swatch"
      data-theme={theme}
      className={cn('flex shrink-0 items-center', className)}
      aria-hidden
    >
      <span className="size-4 rounded-full bg-background ring-1 ring-border" />
      <span className="-ml-1 size-4 rounded-full bg-primary ring-1 ring-border" />
      <span className="-ml-1 size-4 rounded-full bg-accent ring-1 ring-border" />
    </span>
  );
}

/** The colour themes as a row of buttons, one of which is chosen. Used in Settings. */
export function ColorThemePicker() {
  const { colorTheme, setColorTheme } = useTheme();
  return (
    <div role="radiogroup" aria-label="Colour theme" className="grid gap-2 sm:grid-cols-2">
      {COLOR_THEMES.map(({ value, label }) => {
        const chosen = colorTheme === value;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={chosen}
            onClick={() => setColorTheme(value)}
            className={cn(
              'flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left text-sm font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
              chosen ? 'border-primary bg-primary/5' : 'bg-background hover:border-primary/50',
            )}
          >
            <ThemeSwatch theme={value} />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {chosen ? <CheckIcon className="size-4 shrink-0 text-primary" aria-hidden /> : null}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The quick switch on the public pages: light or dark, and the colour theme. Inside the app
 * the same choices are on the Settings page instead (the owner's choice, 2026-11-27).
 */
export function ThemeToggle() {
  const { theme = 'system', setTheme, colorTheme, setColorTheme } = useTheme();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Change theme">
          <SunIcon className="dark:hidden" aria-hidden />
          <MoonIcon className="hidden dark:block" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Mode</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
          {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
            <DropdownMenuRadioItem key={value} value={value}>
              <Icon aria-hidden />
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Theme</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={colorTheme} onValueChange={setColorTheme}>
          {COLOR_THEMES.map(({ value, label }) => (
            <DropdownMenuRadioItem key={value} value={value}>
              <ThemeSwatch theme={value} />
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
