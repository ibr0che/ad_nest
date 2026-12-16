import { readFileSync } from 'node:fs';
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppearanceCard } from '@/components/AccountCards';
import {
  COLOR_THEMES,
  DEFAULT_COLOR_THEME,
  ThemeProvider,
  useTheme,
} from '@/components/theme-provider';

const root = document.documentElement;
const css = readFileSync('src/index.css', 'utf8');

/** The provider's colour-theme logic, which stays although nothing offers a choice. */
const renderProvider = () => renderHook(() => useTheme(), { wrapper: ThemeProvider }).result;

beforeEach(() => {
  // The test browser has no matchMedia; "System" mode asks it whether the device is dark.
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  window.localStorage.clear();
  delete root.dataset.theme;
});

afterEach(() => vi.unstubAllGlobals());

describe('colours', () => {
  it('has one colour scheme, the default, which needs nothing set on the page', () => {
    const theme = renderProvider();

    expect(COLOR_THEMES.map((option) => option.value)).toEqual([DEFAULT_COLOR_THEME]);
    expect(theme.current.colorTheme).toBe(DEFAULT_COLOR_THEME);
    expect(root.dataset.theme).toBeUndefined();
  });

  it('offers only light or dark in Settings, with no colour theme picker', () => {
    render(
      <ThemeProvider>
        <AppearanceCard />
      </ThemeProvider>,
    );

    const mode = screen.getByRole('radiogroup', { name: 'Mode' });
    expect(
      within(mode)
        .getAllByRole('radio')
        .map((tile) => tile.textContent),
    ).toEqual(['Light', 'Dark', 'System']);
    fireEvent.click(within(mode).getByRole('radio', { name: 'Dark' }));
    expect(within(mode).getByRole('radio', { name: 'Dark' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.queryByText('Theme')).not.toBeInTheDocument();
  });

  it('falls back to the default for a theme that was saved before themes were removed', () => {
    window.localStorage.setItem('adnest-color-theme', 'blue');
    const theme = renderProvider();

    expect(theme.current.colorTheme).toBe(DEFAULT_COLOR_THEME);
    expect(root.dataset.theme).toBeUndefined();
    act(() => theme.current.setColorTheme('blue'));
    expect(root.dataset.theme).toBeUndefined();
  });

  it('keeps the stylesheet and the start-up script in step with COLOR_THEMES', () => {
    const others = COLOR_THEMES.map((option) => option.value).filter(
      (value) => value !== DEFAULT_COLOR_THEME,
    );
    const named = [...css.matchAll(/\[data-theme='([a-z-]+)'\]/g)].map((match) => match[1]);
    expect(new Set(named)).toEqual(new Set(others));

    const html = readFileSync('index.html', 'utf8');
    const list = /var colorThemes = \[([^\]]*)\]/.exec(html)?.[1] ?? '';
    expect([...list.matchAll(/'([a-z-]+)'/g)].map((match) => match[1])).toEqual(others);
  });

  it('keeps text readable on every fill and surface, by day and at night', () => {
    const block = (selector: string) => css.slice(css.indexOf(selector)).split('}')[0] ?? '';
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((at) => {
        const c = parseInt(hex.slice(at, at + 2), 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const selector of [':root,\n[data-theme] {', '.dark,\n.dark [data-theme] {']) {
      const rules = block(selector);
      const colour = (name: string) => {
        const hex = new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(rules)?.[1];
        if (!hex) throw new Error(`${selector} has no --${name}`);
        return hex;
      };
      const pairs = [
        ['primary-foreground', 'primary'],
        ['secondary-foreground', 'secondary'],
        ['accent-foreground', 'accent'],
        ['on-solid', 'success-solid'],
        ['on-solid', 'destructive-solid'],
        ...['card', 'background', 'muted'].flatMap((surface) =>
          ['foreground', 'muted-foreground', 'brand', 'success', 'destructive', 'warning'].map(
            (text) => [text, surface],
          ),
        ),
      ] as [string, string][];
      for (const [text, fill] of pairs) {
        const [a, b] = [luminance(colour(text)), luminance(colour(fill))];
        const contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        // WCAG AA for normal text.
        expect(contrast, `${text} on ${fill}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('does not change light or dark mode', () => {
    root.classList.add('dark');
    window.localStorage.setItem('adnest-theme', 'dark');
    const theme = renderProvider();
    act(() => theme.current.setColorTheme(DEFAULT_COLOR_THEME));

    expect(root.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem('adnest-theme')).toBe('dark');
    root.classList.remove('dark');
  });
});
