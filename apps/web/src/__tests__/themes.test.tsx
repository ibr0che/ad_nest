import { readFileSync } from 'node:fs';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COLOR_THEMES, ThemeProvider } from '@/components/theme-provider';
import { ColorThemePicker } from '@/components/ThemeToggle';

const root = document.documentElement;
const renderPicker = () =>
  render(
    <ThemeProvider>
      <ColorThemePicker />
    </ThemeProvider>,
  );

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

describe('colour themes', () => {
  it('offers Basic and themes that differ only in their main colour, starting on Basic', () => {
    renderPicker();

    expect(COLOR_THEMES.map((theme) => theme.value)).toEqual([
      'basic',
      'blue',
      'indigo',
      'violet',
      'pink',
      'green',
      'graphite',
      'indigo-graphite',
    ]);
    expect(screen.getAllByRole('radio')).toHaveLength(COLOR_THEMES.length);
    expect(screen.getByRole('radio', { name: 'Basic' })).toBeChecked();
    expect(root.dataset.theme).toBeUndefined();
  });

  it('has a colour block in the stylesheet for every theme, and none for any other', () => {
    const css = readFileSync('src/index.css', 'utf8');
    const named = [...css.matchAll(/\[data-theme='([a-z-]+)'\]/g)].map((match) => match[1]);
    expect(new Set(named)).toEqual(
      new Set(COLOR_THEMES.map((theme) => theme.value).filter((value) => value !== 'basic')),
    );
  });

  it('lists the same themes in the start-up script that applies one before the first paint', () => {
    const html = readFileSync('index.html', 'utf8');
    const list = /var colorThemes = \[([^\]]*)\]/.exec(html)?.[1] ?? '';
    const values = [...list.matchAll(/'([a-z-]+)'/g)].map((match) => match[1]);
    expect(values).toEqual(
      COLOR_THEMES.map((theme) => theme.value).filter((value) => value !== 'basic'),
    );
  });

  it('applies a chosen theme to the whole page and remembers it', () => {
    renderPicker();
    fireEvent.click(screen.getByRole('radio', { name: 'Violet' }));

    expect(root.dataset.theme).toBe('violet');
    expect(window.localStorage.getItem('adnest-color-theme')).toBe('violet');
    expect(screen.getByRole('radio', { name: 'Violet' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Basic' })).not.toBeChecked();
  });

  it('goes back to Basic by removing the theme, not by naming one', () => {
    renderPicker();
    fireEvent.click(screen.getByRole('radio', { name: 'Green' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Basic' }));

    expect(root.dataset.theme).toBeUndefined();
    expect(window.localStorage.getItem('adnest-color-theme')).toBe('basic');
  });

  it('uses the remembered theme on the next visit, and falls back to Basic for one it does not know', () => {
    window.localStorage.setItem('adnest-color-theme', 'green');
    const first = renderPicker();
    expect(root.dataset.theme).toBe('green');
    first.unmount();

    // A theme that does not exist (say, an old choice still saved on the device).
    window.localStorage.setItem('adnest-color-theme', 'neon');
    delete root.dataset.theme;
    renderPicker();
    expect(screen.getByRole('radio', { name: 'Basic' })).toBeChecked();
    expect(root.dataset.theme).toBeUndefined();
  });

  it('has darker grey fills inside Graphite edges in the Indigo & Graphite theme', () => {
    const css = readFileSync('src/index.css', 'utf8');
    // The section itself (the theme's own block above only names it).
    const section = css.slice(css.lastIndexOf('EDGES AND FILLS'));
    const block = (selector: string) =>
      section.slice(section.indexOf(selector)).split('}')[0] ?? '';
    const lightness = (text: string, name: string) =>
      Number(new RegExp(`--${name}: oklch\\(([0-9.]+)`).exec(text)?.[1]);

    for (const mode of [
      "[data-theme='indigo-graphite'] {",
      ".dark [data-theme='indigo-graphite'] {",
    ]) {
      const rules = block(mode);
      // A grey (almost no colour), darker than the borders around it.
      expect(rules).toMatch(/--primary: oklch\([0-9.]+ 0\.0\d+ /);
      expect(lightness(rules, 'primary')).toBeLessThan(lightness(rules, 'border'));
    }
  });

  it('does not change light or dark mode', () => {
    root.classList.add('dark');
    window.localStorage.setItem('adnest-theme', 'dark');
    renderPicker();
    fireEvent.click(screen.getByRole('radio', { name: 'Blue' }));

    expect(root.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem('adnest-theme')).toBe('dark');
    root.classList.remove('dark');
  });
});
