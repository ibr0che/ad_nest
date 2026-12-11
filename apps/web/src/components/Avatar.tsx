import { useState } from 'react';
import { avatarUrl } from '@/lib/avatar';
import { cn } from '@/lib/utils';

/**
 * A person's picture, or the first letter of their name on the main colour when they have
 * none (or it fails to load). Decorative: the name is always given next to it or in a label.
 */
export function Avatar({
  name,
  path,
  className,
}: {
  name: string;
  path: string | null | undefined;
  className?: string;
}) {
  const url = avatarUrl(path);
  // A picture that failed to load falls back to the letter until the path changes.
  const [failed, setFailed] = useState<string | null>(null);
  const showPicture = url !== null && failed !== url;

  return (
    <span
      aria-hidden
      className={cn(
        'flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary text-xs font-semibold text-primary-foreground uppercase ring-2 ring-foreground/15',
        className,
      )}
    >
      {showPicture ? (
        <img src={url} alt="" className="size-full object-cover" onError={() => setFailed(url)} />
      ) : (
        name.charAt(0)
      )}
    </span>
  );
}
