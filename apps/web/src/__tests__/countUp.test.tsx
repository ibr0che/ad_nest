import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCountUp } from '@/hooks/useCountUp';

/** Every value the hook returns while `ms` of animation plays, one frame at a time. */
function play(result: { current: number }, ms: number): number[] {
  const seen: number[] = [];
  for (let elapsed = 0; elapsed < ms; elapsed += 16) {
    act(() => {
      vi.advanceTimersByTime(16);
    });
    seen.push(result.current);
  }
  return seen;
}

describe('useCountUp', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('counts up from 0 when it first appears', () => {
    const { result } = renderHook(({ target }) => useCountUp(target), {
      initialProps: { target: 16 },
    });
    expect(result.current).toBe(0);

    const seen = play(result, 800);
    expect(seen.at(-1)).toBe(16);
    expect(seen.some((value) => value > 0 && value < 16)).toBe(true);
  });

  it('moves from the number shown to a higher one without going back to 0', () => {
    const { result, rerender } = renderHook(({ target }) => useCountUp(target), {
      initialProps: { target: 16 },
    });
    play(result, 800);

    rerender({ target: 17 });
    const seen = play(result, 800);
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(16);
    expect(seen.at(-1)).toBe(17);
  });

  it('moves down to a lower number without going back to 0', () => {
    const { result, rerender } = renderHook(({ target }) => useCountUp(target), {
      initialProps: { target: 8 },
    });
    play(result, 800);

    rerender({ target: 7 });
    const seen = play(result, 800);
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(7);
    expect(Math.max(...seen)).toBeLessThanOrEqual(8);
    expect(seen.at(-1)).toBe(7);
  });

  it('carries on from where it was when the number changes mid-count', () => {
    const { result, rerender } = renderHook(({ target }) => useCountUp(target), {
      initialProps: { target: 100 },
    });
    play(result, 200);
    const midway = result.current;
    expect(midway).toBeGreaterThan(0);
    expect(midway).toBeLessThan(100);

    rerender({ target: 50 });
    const seen = play(result, 800);
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(Math.min(midway, 50));
    expect(seen.at(-1)).toBe(50);
  });

  it('shows the number at once, with no counting, when it is switched off', () => {
    const { result, rerender } = renderHook(({ target }) => useCountUp(target, 700, false), {
      initialProps: { target: 16 },
    });
    // No frame has run yet, and it is already the real number rather than 0.
    expect(result.current).toBe(16);

    rerender({ target: 15 });
    expect(result.current).toBe(15);
    expect(play(result, 800).every((value) => value === 15)).toBe(true);
  });
});
