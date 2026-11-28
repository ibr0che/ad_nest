import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

/** Light or dark, or whatever the device says. */
export type Theme = 'light' | 'dark' | 'system';

/**
 * The colour themes. Each one is a block of "dials" in index.css and works in light and in
 * dark mode. `basic` is the app's original colours and applies when nothing is chosen.
 */
export const COLOR_THEMES = [
  { value: 'basic', label: 'Basic' },
  { value: 'sunset', label: 'Sunset' },
  { value: 'rainforest', label: 'Rainforest' },
] as const;
export type ColorTheme = (typeof COLOR_THEMES)[number]['value'];

/** Must match the keys used by the inline script in index.html. */
const STORAGE_KEY = 'adnest-theme';
const COLOR_STORAGE_KEY = 'adnest-color-theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

type ThemeContextValue = {
  theme: Theme;
  setTheme: (theme: string) => void;
  colorTheme: ColorTheme;
  setColorTheme: (colorTheme: string) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

const isTheme = (value: unknown): value is Theme =>
  value === 'light' || value === 'dark' || value === 'system';
const isColorTheme = (value: unknown): value is ColorTheme =>
  COLOR_THEMES.some((option) => option.value === value);

/** Reads a saved choice. Storage can be unavailable (private mode, blocked site data). */
function readStored<T>(key: string, isValid: (value: unknown) => value is T, fallback: T): T {
  try {
    const stored = window.localStorage.getItem(key);
    return isValid(stored) ? stored : fallback;
  } catch {
    return fallback;
  }
}

function store(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // The choice still applies for this visit.
  }
}

function applyTheme(theme: Theme) {
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia(DARK_QUERY).matches);
  document.documentElement.classList.toggle('dark', dark);
}

/** The colours hang off `data-theme` on <html>; Basic is simply the absence of it. */
function applyColorTheme(colorTheme: ColorTheme) {
  if (colorTheme === 'basic') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = colorTheme;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => readStored(STORAGE_KEY, isTheme, 'system'));
  const [colorTheme, setColorThemeState] = useState<ColorTheme>(() =>
    readStored(COLOR_STORAGE_KEY, isColorTheme, 'basic'),
  );

  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'system') return;
    // Follow the device setting live while "System" is selected.
    const media = window.matchMedia(DARK_QUERY);
    const onChange = () => applyTheme('system');
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [theme]);

  useEffect(() => {
    applyColorTheme(colorTheme);
  }, [colorTheme]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      setTheme: (next) => {
        if (!isTheme(next)) return;
        store(STORAGE_KEY, next);
        setThemeState(next);
      },
      colorTheme,
      setColorTheme: (next) => {
        if (!isColorTheme(next)) return;
        store(COLOR_STORAGE_KEY, next);
        setColorThemeState(next);
      },
    }),
    [theme, colorTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useTheme must be used inside <ThemeProvider>');
  return value;
}
