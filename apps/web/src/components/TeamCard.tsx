import { useState } from 'react';
import { toast } from 'sonner';
import type { Profile } from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { MoreInfo } from '@/components/Fold';
import { InviteUserForm } from '@/components/InviteUserForm';
import { DataState } from '@/components/states';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { useInviteMember, useOrgMembers, useRemoveMember, useUpdateMember } from '@/hooks/queries';
import { errorMessage } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The caller's colleagues. Owners can also invite people and choose who else is an owner;
 * the API enforces the same rules.
 */
export function TeamCard() {
  const { user: me } = useCurrentUser();
  const isOwner = me.org_role === 'owner';
  const members = useOrgMembers({ limit: 100, offset: 0 });
  const invite = useInviteMember();
  const updateMember = useUpdateMember();
  const removeMember = useRemoveMember();
  const [toRemove, setToRemove] = useState<Profile | null>(null);

  function confirmRemove() {
    if (!toRemove) return;
    removeMember.mutate(toRemove.id, {
      onSuccess: () => toast.success(`${toRemove.full_name ?? toRemove.email} was removed`),
      onError: (error) => toast.error(errorMessage(error)),
      onSettled: () => setToRemove(null),
    });
  }

  function changeRole(member: Profile) {
    const org_role = member.org_role === 'owner' ? 'member' : 'owner';
    updateMember.mutate(
      { id: member.id, input: { org_role } },
      {
        onSuccess: () =>
          toast.success(
            `${member.full_name ?? member.email} is now ${org_role === 'owner' ? 'an owner' : 'a member'}`,
          ),
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Team</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <DataState
          query={members}
          loadingRows={2}
          isEmpty={(page) => page.data.length === 0}
          empty={{ title: 'No team members yet' }}
        >
          {(page) => (
            <ul className="divide-y">
              {ownersFirst(page.data).map((member) => {
                const isSelf = member.id === me.id;
                const memberIsOwner = member.org_role === 'owner';
                return (
                  <li
                    key={member.id}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2"
                  >
                    <div className="min-w-0">
                      <p
                        className={cn(
                          'truncate text-sm',
                          memberIsOwner ? 'font-bold' : 'font-medium',
                        )}
                      >
                        {/* Name on top and email under it for everyone; no name is invented
                            when none is saved. */}
                        {member.full_name ?? (
                          <span className="font-normal text-muted-foreground">No name yet</span>
                        )}
                        {isSelf ? (
                          <span className="ml-2 text-xs font-normal text-muted-foreground">
                            (you)
                          </span>
                        ) : null}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">{member.email}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {member.disabled_at ? <Badge variant="destructive">Disabled</Badge> : null}
                      <Badge variant={member.org_role === 'owner' ? 'default' : 'secondary'}>
                        {member.org_role === 'owner' ? 'Owner' : 'Member'}
                      </Badge>
                      {isOwner && !isSelf ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={updateMember.isPending}
                          aria-label={`${member.org_role === 'owner' ? 'Make member' : 'Make owner'}: ${member.email}`}
                          onClick={() => changeRole(member)}
                        >
                          {member.org_role === 'owner' ? 'Make member' : 'Make owner'}
                        </Button>
                      ) : null}
                      {isOwner && !isSelf ? (
                        <Button
                          variant="reject"
                          size="sm"
                          disabled={removeMember.isPending}
                          aria-label={`Remove: ${member.email}`}
                          onClick={() => setToRemove(member)}
                        >
                          Remove
                        </Button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </DataState>
        <Separator />
        {isOwner ? (
          <div id="invite" className="space-y-3">
            <div className="space-y-1">
              <p className="text-sm font-medium">Invite a team member</p>
              <MoreInfo>
                <p>
                  They join as a member. Someone new gets an email with a link to choose a password;
                  someone who already has an account is added straight away.
                </p>
              </MoreInfo>
            </div>
            <InviteUserForm
              onInvite={({ email, full_name }) => invite.mutateAsync({ email, full_name })}
            />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Only an owner can invite people. Ask an owner of your organization to add them.
          </p>
        )}
      </CardContent>

      <AlertDialog open={toRemove !== null} onOpenChange={(open) => !open && setToRemove(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {toRemove?.full_name ?? toRemove?.email}?</AlertDialogTitle>
            <AlertDialogDescription>
              They keep their account but lose access to this organization. You can add them back
              later by inviting the same email address.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removeMember.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="reject"
              disabled={removeMember.isPending}
              onClick={(event) => {
                // Keep the dialog open until the request settles.
                event.preventDefault();
                confirmRemove();
              }}
            >
              {removeMember.isPending ? 'Removing…' : 'Remove from organization'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

/** Owners at the top, then members; each group keeps the order the API sent. */
function ownersFirst(members: Profile[]): Profile[] {
  return [
    ...members.filter((member) => member.org_role === 'owner'),
    ...members.filter((member) => member.org_role !== 'owner'),
  ];
}
