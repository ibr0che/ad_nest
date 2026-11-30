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
  it('starts on Basic, which needs nothing set on the page', () => {
    renderPicker();

    expect(COLOR_THEMES.map((theme) => theme.value)).toEqual([
      'basic',
      'sunset',
      'rainforest',
      'glass',
    ]);
    expect(screen.getByRole('radio', { name: 'Basic' })).toBeChecked();
    expect(root.dataset.theme).toBeUndefined();
  });

  it('applies a chosen theme to the whole page and remembers it', () => {
    renderPicker();
    fireEvent.click(screen.getByRole('radio', { name: 'Sunset' }));

    expect(root.dataset.theme).toBe('sunset');
    expect(window.localStorage.getItem('adnest-color-theme')).toBe('sunset');
    expect(screen.getByRole('radio', { name: 'Sunset' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Basic' })).not.toBeChecked();
  });

  it('applies Sunset glass like any other theme', () => {
    renderPicker();
    fireEvent.click(screen.getByRole('radio', { name: 'Sunset glass' }));

    expect(root.dataset.theme).toBe('glass');
    expect(window.localStorage.getItem('adnest-color-theme')).toBe('glass');
  });

  it('goes back to Basic by removing the theme, not by naming one', () => {
    renderPicker();
    fireEvent.click(screen.getByRole('radio', { name: 'Rainforest' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Basic' }));

    expect(root.dataset.theme).toBeUndefined();
    expect(window.localStorage.getItem('adnest-color-theme')).toBe('basic');
  });

  it('uses the remembered theme on the next visit, and ignores a value it does not know', () => {
    window.localStorage.setItem('adnest-color-theme', 'rainforest');
    const first = renderPicker();
    expect(root.dataset.theme).toBe('rainforest');
    first.unmount();

    window.localStorage.setItem('adnest-color-theme', 'neon');
    delete root.dataset.theme;
    renderPicker();
    expect(screen.getByRole('radio', { name: 'Basic' })).toBeChecked();
    expect(root.dataset.theme).toBeUndefined();
  });

  it('does not change light or dark mode', () => {
    root.classList.add('dark');
    window.localStorage.setItem('adnest-theme', 'dark');
    renderPicker();
    fireEvent.click(screen.getByRole('radio', { name: 'Sunset' }));

    expect(root.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem('adnest-theme')).toBe('dark');
    root.classList.remove('dark');
  });
});
