import { useEffect, useRef, useState } from 'react';
import { usePrefersReducedMotion } from './usePrefersReducedMotion';

function easeOutCubic(t: number) {
  return 1 - Math.pow(1 - t, 3);
}

/** Animates a number towards `target`. On mount it counts up from 0 (so a page that remounts
 * on every navigation, like our routed pages, replays the count each time). When `target`
 * changes afterwards it moves from the number currently shown, up or down, and never goes
 * back through 0. Returns `target` directly, with no animation, when the visitor prefers
 * reduced motion or when `enabled` is false (a tile that should simply show its number). */
export function useCountUp(target: number, durationMs = 700, enabled = true) {
  const reduced = usePrefersReducedMotion();
  const [value, setValue] = useState(0);
  // The number on screen right now: where the next animation starts from.
  const shown = useRef(0);

  useEffect(() => {
    if (reduced || !enabled) return;
    const from = shown.current;
    if (from === target) return;
    const start = performance.now();
    let frame = 0;
    function tick(now: number) {
      const progress = Math.min(1, (now - start) / durationMs);
      const next = from + (target - from) * easeOutCubic(progress);
      shown.current = next;
      setValue(next);
      if (progress < 1) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, reduced, durationMs, enabled]);

  return reduced || !enabled ? target : value;
}
