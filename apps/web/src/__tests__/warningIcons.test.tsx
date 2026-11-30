import { readFileSync } from 'node:fs';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FormError } from '@/components/FormField';

describe('warning icons', () => {
  it('marks the icon on an error message as a warning', () => {
    const { container } = render(<FormError message="Something went wrong" />);
    expect(container.querySelector('svg.lucide')).toHaveClass('warning-icon');
  });

  it('are red and pulse slowly, and stay still for people who ask for less motion', () => {
    const css = readFileSync('src/index.css', 'utf8');
    const rule = /svg\.lucide\.warning-icon \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('color: var(--destructive)');
    expect(rule).toMatch(/animation: warning-pulse 2s /);
    expect(css).toMatch(
      /prefers-reduced-motion: reduce\)\s*\{\s*svg\.lucide\.warning-icon\s*\{\s*animation: none;/,
    );
  });
});
