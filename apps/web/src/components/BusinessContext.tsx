import { BuildingIcon } from '@/components/icons';
import { useCurrentUser } from '@/auth/AuthContext';
import { cn } from '@/lib/utils';

/**
 * Which business an action applies to, shown where changes to money are decided: the
 * organization's name (the owner's choice, 2026-11-30, dropped the Google Ads account and
 * Shopify store from this line). Every action is still scoped by the API to the caller's own
 * organization and its connected account; this only makes it visible.
 */
export function BusinessContext({ className }: { className?: string }) {
  const { organization } = useCurrentUser();
  if (!organization) return null;

  return (
    <p
      className={cn('flex items-center gap-2 text-sm text-muted-foreground', className)}
      aria-label="Business these changes apply to"
    >
      <BuildingIcon className="size-4" aria-hidden />
      <span className="font-medium text-foreground">{organization.name}</span>
    </p>
  );
}
