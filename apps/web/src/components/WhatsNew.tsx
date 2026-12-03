import { useEffect, useState } from 'react';
import { useAuth, useCurrentUser } from '@/auth/AuthContext';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { RELEASE_NOTES, unseenNotes, type ReleaseNote } from '@/lib/releaseNotes';
import { supabase } from '@/lib/supabase';

const dateFormat = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

const storageKey = (userId: string) => `adnest-whats-new-seen:${userId}`;
/** What this device remembers, for when saving to the account did not work. */
function readLocal(userId: string): string | null {
  try {
    return window.localStorage.getItem(storageKey(userId));
  } catch {
    return null;
  }
}
function writeLocal(userId: string, id: string) {
  try {
    window.localStorage.setItem(storageKey(userId), id);
  } catch {
    // Storage is off (private window): the account's copy is the only one.
  }
}
const marker = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;
/** The newest of the markers that are known (ids compare as text, see releaseNotes.ts). */
const newest = (...ids: (string | null)[]) =>
  ids.reduce<string | null>(
    (best, id) => (id !== null && (best === null || id > best) ? id : best),
    null,
  );

/**
 * The "What's new" pop-up: the first time someone opens the app after a deploy that added
 * release notes, one pop-up lists every note they have not seen, newest first. Closing it in
 * any way (the button, the X, Escape, a click outside) counts as seen.
 *
 * What a person has seen is the id of the newest note they closed, kept with their Supabase
 * account in `user_metadata.whats_new_seen` (the same place as their theme, see
 * auth/AccountTheme.tsx), so it follows them from device to device. The account is asked
 * once per visit, because the copy inside the stored session can be up to an hour old and
 * would show again what was closed on another device. Nothing is shown until that answer is
 * back. This device also remembers, so a save that fails does not bring the pop-up back here.
 *
 * Mounted once for every signed-in page, in `RequireAuth`. `notes` is for tests.
 */
export function WhatsNew({ notes = RELEASE_NOTES }: { notes?: ReleaseNote[] }) {
  const { session } = useAuth();
  const { user } = useCurrentUser();
  const userId = session?.user.id ?? null;
  const sessionSeen = marker(session?.user.user_metadata?.whats_new_seen);

  // The newest note this person is known to have seen; unknown (null) until the account
  // has answered for this user.
  const [known, setKnown] = useState<{ userId: string; seen: string | null } | null>(null);
  useEffect(() => {
    if (!userId) return;
    let current = true;
    void supabase.auth
      .getUser()
      .then(({ data }) => {
        if (!current) return;
        const fromAccount =
          data.user?.id === userId ? marker(data.user.user_metadata?.whats_new_seen) : null;
        setKnown({ userId, seen: newest(fromAccount, sessionSeen, readLocal(userId)) });
      })
      // Offline or refused: go by what the session and this device know.
      .catch(() => {
        if (current) setKnown({ userId, seen: newest(sessionSeen, readLocal(userId)) });
      });
    return () => {
      current = false;
    };
    // Asked once per person per visit: the session's copy changing later is this device's
    // own save coming back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const unseen =
    userId && known?.userId === userId
      ? unseenNotes(notes, { seen: known.seen, accountCreated: user.created_at, role: user.role })
      : [];
  if (!userId || unseen.length === 0) return null;

  function close() {
    const latest = unseen[0]!.id;
    writeLocal(userId!, latest);
    setKnown({ userId: userId!, seen: latest });
    // Nothing the person can do about a failed save, and this device remembers anyway.
    void supabase.auth
      .updateUser({ data: { whats_new_seen: latest } })
      .then(() => {})
      .catch(() => {});
  }

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>What&apos;s new</DialogTitle>
          <DialogDescription className="sr-only">
            Changes to AdNest since you were last here.
          </DialogDescription>
        </DialogHeader>
        <div className="-mr-2 max-h-[60vh] space-y-5 overflow-y-auto pr-2">
          {unseen.map((note) => (
            <section key={note.id}>
              <p className="text-xs text-muted-foreground">
                {dateFormat.format(new Date(`${note.date}T00:00:00Z`))}
              </p>
              <h3 className="mt-0.5 text-sm font-semibold">{note.title}</h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-pretty marker:text-muted-foreground">
                {note.points.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button>Got it</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
