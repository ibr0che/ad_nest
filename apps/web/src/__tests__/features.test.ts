import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '@adnest/shared';
import { FEATURE_LABELS } from '@/lib/features';

describe('feature labels', () => {
  it('has a label decision for every capability', () => {
    expect(Object.keys(FEATURE_LABELS).sort()).toEqual([...CAPABILITIES].sort());
  });
});
