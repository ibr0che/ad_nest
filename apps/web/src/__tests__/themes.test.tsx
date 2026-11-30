import { readFileSync } from 'node:fs';
import { act, render, renderHook, screen } from '@testing-library/react';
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

    expect(screen.getByRole('combobox', { name: 'Mode' })).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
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

  it('fills things in a darker grey than the borders around them, by day and at night', () => {
    // The section itself (the colours' header only names it).
    const section = css.slice(css.lastIndexOf('EDGES AND FILLS'));
    const block = (selector: string) =>
      section.slice(section.indexOf(selector)).split('}')[0] ?? '';
    const lightness = (text: string, name: string) =>
      Number(new RegExp(`--${name}: oklch\\(([0-9.]+)`).exec(text)?.[1]);

    for (const selector of [':root,\n[data-theme] {', '.dark,\n.dark [data-theme] {']) {
      const rules = block(selector);
      // A grey (almost no colour), darker than the borders.
      expect(rules).toMatch(/--primary: oklch\([0-9.]+ 0\.0\d+ /);
      expect(lightness(rules, 'primary')).toBeLessThan(lightness(rules, 'border'));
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
