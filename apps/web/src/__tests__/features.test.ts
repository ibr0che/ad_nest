import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '@adnest/shared';
import { FEATURE_LABELS } from '@/lib/features';
import { usageColor } from '@/lib/plan';

describe('feature labels and usage colours', () => {
  it('blends a usage colour from the green end to the warning red', () => {
    expect(usageColor(0, 100)).toBe('color-mix(in oklch, var(--destructive) 0%, var(--meter-low))');
    expect(usageColor(50, 100)).toBe(
      'color-mix(in oklch, var(--destructive) 50%, var(--meter-low))',
    );
    expect(usageColor(100, 100)).toBe(
      'color-mix(in oklch, var(--destructive) 100%, var(--meter-low))',
    );
    // Over the limit is still all red, never past it.
    expect(usageColor(250, 100)).toBe(usageColor(100, 100));
  });

  it('has a label decision for every capability', () => {
    expect(Object.keys(FEATURE_LABELS).sort()).toEqual([...CAPABILITIES].sort());
  });
});
