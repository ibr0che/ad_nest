import { useEffect, useRef, useState } from 'react';
import { CheckIcon } from '@/components/icons';

/** How long the note stays beside the button. */
const SHOWN_MS = 2500;

/**
 * "Saved", for a moment, beside the control that saved: the confirmation is where the owner
 * is looking. `flash()` after a successful save; a new save restarts it. Announced politely.
 */
export function useSavedNote() {
  const [shown, setShown] = useState<string | null>(null);
  const [key, setKey] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const flash = (message = 'Saved') => {
    clearTimeout(timer.current);
    setShown(message);
    setKey((k) => k + 1);
    timer.current = setTimeout(() => setShown(null), SHOWN_MS);
  };
  const note = (
    <span
      role="status"
      className="inline-flex min-h-5 items-center text-sm font-medium text-success"
    >
      {shown ? (
        <span key={key} className="saved-pop inline-flex items-center gap-1">
          <CheckIcon className="size-4" aria-hidden />
          {shown}
        </span>
      ) : null}
    </span>
  );
  return { flash, note };
}
