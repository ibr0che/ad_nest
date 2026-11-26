import { useEffect } from 'react';
import { SITE_NAME } from '@/lib/site';

/** Names the page in the browser tab while it is shown, and restores the old title after. */
export function usePageTitle(title: string) {
  useEffect(() => {
    const previous = document.title;
    document.title = `${title} · ${SITE_NAME}`;
    return () => {
      document.title = previous;
    };
  }, [title]);
}
