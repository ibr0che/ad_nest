import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

/** Light or dark, or whatever the device says. */
export type Theme = 'light' | 'dark' | 'system';

/**
 * The colour themes. Each one is a block of "dials" in index.css and works in light and in
 * dark mode. Today there is only the app's own colours, Indigo & Graphite, and no way to pick
 * another (the owner's choice, 2026-11-30); the rest of the machinery (remembering a choice
 * on the device and in the account, applying it before the first paint) is kept so themes
 * can be offered again by adding entries here and blocks in index.css.
 */
export const COLOR_THEMES = [{ value: 'default', label: 'Indigo & Graphite' }] as const;
export type ColorTheme = (typeof COLOR_THEMES)[number]['value'];
/** The app's own colours: no `data-theme` on the page. */
export const DEFAULT_COLOR_THEME: ColorTheme = 'default';

/** Must match the keys used by the inline script in index.html. */
const STORAGE_KEY = 'adnest-theme';
const COLOR_STORAGE_KEY = 'adnest-color-theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

/** What a person picked: the mode, the colour theme, or (from their account) both. */
export type ThemeChoice = { theme_mode?: Theme; color_theme?: ColorTheme };

type ThemeContextValue = {
  theme: Theme;
  /** For a person's own pick: applies it, remembers it on this device, and tells listeners. */
  setTheme: (theme: string) => void;
  colorTheme: ColorTheme;
  setColorTheme: (colorTheme: string) => void;
  /**
   * Applies a choice that was saved elsewhere (the person's account) and remembers it on
   * this device, without telling listeners: it is not a new pick. Unknown values are ignored.
   */
  applySaved: (choice: { theme_mode?: unknown; color_theme?: unknown }) => void;
  /** Calls `listener` whenever the person picks a mode or a theme. Returns how to stop. */
  onChoice: (listener: (choice: ThemeChoice) => void) => () => void;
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

/** The colours hang off `data-theme` on <html>; the default is simply the absence of it. */
function applyColorTheme(colorTheme: ColorTheme) {
  if (colorTheme === DEFAULT_COLOR_THEME) delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = colorTheme;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => readStored(STORAGE_KEY, isTheme, 'system'));
  const [colorTheme, setColorThemeState] = useState<ColorTheme>(() =>
    readStored(COLOR_STORAGE_KEY, isColorTheme, DEFAULT_COLOR_THEME),
  );

  const listeners = useRef(new Set<(choice: ThemeChoice) => void>());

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

  // These never change, so something that depends on them does not run again each time
  // the theme does.
  const actions = useMemo<Omit<ThemeContextValue, 'theme' | 'colorTheme'>>(
    () => ({
      setTheme: (next) => {
        if (!isTheme(next)) return;
        store(STORAGE_KEY, next);
        setThemeState(next);
        listeners.current.forEach((listener) => listener({ theme_mode: next }));
      },
      setColorTheme: (next) => {
        if (!isColorTheme(next)) return;
        store(COLOR_STORAGE_KEY, next);
        setColorThemeState(next);
        listeners.current.forEach((listener) => listener({ color_theme: next }));
      },
      applySaved: ({ theme_mode, color_theme }) => {
        if (isTheme(theme_mode)) {
          store(STORAGE_KEY, theme_mode);
          setThemeState(theme_mode);
        }
        if (isColorTheme(color_theme)) {
          store(COLOR_STORAGE_KEY, color_theme);
          setColorThemeState(color_theme);
        }
      },
      onChoice: (listener) => {
        listeners.current.add(listener);
        return () => {
          listeners.current.delete(listener);
        };
      },
    }),
    [],
  );
  const value = useMemo<ThemeContextValue>(
    () => ({ theme, colorTheme, ...actions }),
    [theme, colorTheme, actions],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useTheme must be used inside <ThemeProvider>');
  return value;
}
