import { useEffect, useRef, useState } from 'react';
import { usePrefersReducedMotion } from './usePrefersReducedMotion';

function easeOutCubic(t: number) {
  return 1 - Math.pow(1 - t, 3);
}

/** Animates a number counting up to `target` whenever it changes (including on mount — so a
 * page that remounts on every navigation, like our routed pages, replays the count each time).
 * Returns `target` directly, with no animation, when the visitor prefers reduced motion. */
export function useCountUp(target: number, durationMs = 700) {
  const reduced = usePrefersReducedMotion();
  const [value, setValue] = useState(0);
  const frame = useRef(0);

  useEffect(() => {
    if (reduced) return;
    const start = performance.now();
    function tick(now: number) {
      const progress = Math.min(1, (now - start) / durationMs);
      setValue(target * easeOutCubic(progress));
      if (progress < 1) frame.current = requestAnimationFrame(tick);
    }
    frame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame.current);
  }, [target, reduced, durationMs]);

  return reduced ? target : value;
}
