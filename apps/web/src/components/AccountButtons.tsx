import { LogOutIcon } from '@/components/icons';
import { Link, useMatch } from 'react-router';
import { useAuth, useCurrentUser } from '@/auth/AuthContext';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** Where the account button goes: the person's own profile in Settings. */
export const PROFILE_SETTINGS_PATH = '/settings/profile';

/** The account button: the signed-in person's picture (or initial), which opens their profile. */
export function AccountButton() {
  const { user } = useCurrentUser();
  const name = user.full_name ?? user.email;
  const onProfile = useMatch(PROFILE_SETTINGS_PATH) !== null;

  return (
    <Button
      asChild
      variant="ghost"
      size="icon"
      className={cn(
        'size-9 rounded-full p-0 hover:bg-transparent',
        onProfile && '[&>span]:ring-primary',
      )}
    >
      <Link to={PROFILE_SETTINGS_PATH} aria-label="Your profile" title={name}>
        <Avatar name={name} path={user.avatar_path} className="size-8" />
      </Link>
    </Button>
  );
}

export function SignOutButton({
  className,
  showLabel = false,
}: {
  className?: string;
  /** The words beside the icon, laid out like the rail's other items. */
  showLabel?: boolean;
}) {
  const { signOut } = useAuth();
  return (
    <Button
      variant="ghost"
      size={showLabel ? 'default' : 'icon'}
      className={cn(
        'text-muted-foreground hover:text-foreground',
        showLabel && 'h-11 justify-start gap-3 px-3',
        className,
      )}
      aria-label="Sign out"
      title="Sign out"
      onClick={() => void signOut()}
    >
      <LogOutIcon aria-hidden className={showLabel ? 'size-6' : 'size-5'} />
      {showLabel ? 'Sign out' : null}
    </Button>
  );
}
