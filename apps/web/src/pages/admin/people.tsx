import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ORG_ROLES, ROLES, type OrgRole, type Profile, type Role } from '@adnest/shared';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useDeleteUser, useUpdateUser } from '@/hooks/queries';
import { errorMessage } from '@/lib/format';

/**
 * People in the admin area: the table of a group of people with their roles and access, and
 * the confirmation every change to one of them passes. Used by an organization's page and by
 * the Organizations list (for customers in no organization).
 */

const ROLE_LABELS: Record<Role, string> = { customer: 'Customer', admin: 'Admin' };
const ORG_ROLE_LABELS: Record<OrgRole, string> = { owner: 'Owner', member: 'Member' };

// shortcut: people are grouped from one list of at most 100 (the API's page limit), so past
// 100 accounts some are not shown; upgrade to a per-organization members request then.
export const ALL_PEOPLE = { limit: 100, offset: 0 };
/** Every organization, to find one by its id (same limit). */
export const ALL_ORGANIZATIONS = { limit: 100, offset: 0 };

/** A change to a person, waiting for the admin to confirm. */
export type PendingChange =
  | { kind: 'role'; user: Profile; role: Role }
  | { kind: 'orgRole'; user: Profile; orgRole: OrgRole }
  | { kind: 'access'; user: Profile; disabled: boolean }
  | { kind: 'delete'; user: Profile };

function describe(change: PendingChange): { title: string; body: string; confirm: string } {
  const who = change.user.full_name ?? change.user.email;
  if (change.kind === 'role') {
    return {
      title: `Make ${who} ${change.role === 'admin' ? 'an admin' : 'a customer'}?`,
      body:
        change.role === 'admin'
          ? 'Admins can see every organization and user, and can change roles and access.'
          : 'They will lose access to the admin area.',
      confirm: 'Change role',
    };
  }
  if (change.kind === 'orgRole') {
    return {
      title: `Make ${who} ${change.orgRole === 'owner' ? 'an owner' : 'a member'}?`,
      body:
        change.orgRole === 'owner'
          ? 'Owners can invite people into their organization and choose its other owners.'
          : 'They will no longer be able to invite people or manage the team.',
      confirm: 'Change team role',
    };
  }
  if (change.kind === 'delete') {
    return {
      title: `Delete ${who}'s account?`,
      body: `This deletes ${change.user.email}'s sign-in, profile and picture for good and cannot be undone. Their organization and its data stay, and the activity log keeps what they did. To stop someone signing in without deleting anything, disable their access instead.`,
      confirm: 'Delete account',
    };
  }
  return change.disabled
    ? {
        title: `Disable access for ${who}?`,
        body: 'They will be signed out and unable to sign in until access is restored.',
        confirm: 'Disable access',
      }
    : {
        title: `Restore access for ${who}?`,
        body: 'They will be able to sign in again.',
        confirm: 'Restore access',
      };
}

/** One person's row: their roles, whether they can sign in, and deleting their account. */
function PersonRow({
  user,
  isSelf,
  saving,
  onChange,
}: {
  user: Profile;
  isSelf: boolean;
  saving: boolean;
  onChange: (change: PendingChange) => void;
}) {
  const disabled = user.disabled_at !== null;
  return (
    <TableRow>
      <TableCell>
        <div className="font-medium">
          {user.full_name ?? '—'}
          {isSelf ? (
            <span className="ml-2 text-xs font-normal text-muted-foreground">(you)</span>
          ) : null}
        </div>
        <div className="text-xs text-muted-foreground">{user.email}</div>
      </TableCell>
      <TableCell data-label="Team role">
        {user.organization_id ? (
          <Select
            value={user.org_role}
            disabled={saving}
            onValueChange={(orgRole) => {
              if (orgRole !== user.org_role) {
                onChange({ kind: 'orgRole', user, orgRole: orgRole as OrgRole });
              }
            }}
          >
            <SelectTrigger size="sm" className="w-28" aria-label={`Team role for ${user.email}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ORG_ROLES.map((orgRole) => (
                <SelectItem key={orgRole} value={orgRole}>
                  {ORG_ROLE_LABELS[orgRole]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell data-label="Role">
        <Select
          value={user.role}
          disabled={isSelf || saving}
          onValueChange={(role) => {
            if (role !== user.role) onChange({ kind: 'role', user, role: role as Role });
          }}
        >
          <SelectTrigger size="sm" className="w-32" aria-label={`Role for ${user.email}`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROLES.map((role) => (
              <SelectItem key={role} value={role}>
                {ROLE_LABELS[role]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </TableCell>
      <TableCell data-label="Status">
        <Badge variant={disabled ? 'destructive' : 'success'}>
          {disabled ? 'Disabled' : 'Active'}
        </Badge>
      </TableCell>
      <TableCell className="text-right">
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={isSelf || saving}
            aria-label={`${disabled ? 'Restore' : 'Disable'} access for ${user.email}`}
            onClick={() => onChange({ kind: 'access', user, disabled: !disabled })}
          >
            {disabled ? 'Restore' : 'Disable'}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={isSelf || saving}
            aria-label={`Delete account of ${user.email}`}
            onClick={() => onChange({ kind: 'delete', user })}
          >
            Delete
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

export function PeopleTable({
  people,
  label,
  meId,
  saving,
  onChange,
}: {
  people: Profile[];
  label: string;
  meId: string;
  saving: boolean;
  onChange: (change: PendingChange) => void;
}) {
  return (
    <Table aria-label={label} data-stack>
      <TableHeader>
        <TableRow>
          <TableHead>Person</TableHead>
          <TableHead className="w-36">Team role</TableHead>
          <TableHead className="w-40">Role</TableHead>
          <TableHead className="w-28">Status</TableHead>
          <TableHead className="text-right">Account</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {people.map((user) => (
          <PersonRow
            key={user.id}
            user={user}
            isSelf={user.id === meId}
            saving={saving}
            onChange={onChange}
          />
        ))}
      </TableBody>
    </Table>
  );
}

/** Owners first, then by name or email. */
export const byOwnerThenName = (a: Profile, b: Profile) =>
  (a.org_role === 'owner' ? 0 : 1) - (b.org_role === 'owner' ? 0 : 1) ||
  (a.full_name ?? a.email).localeCompare(b.full_name ?? b.email);

/**
 * Changing a person: `request` opens the confirmation; `dialog` is the confirmation itself,
 * to render once on the page. The request is sent only when the admin confirms.
 */
export function usePeopleChanges(): {
  saving: boolean;
  request: (change: PendingChange) => void;
  dialog: ReactNode;
} {
  const updateUser = useUpdateUser();
  const deleteUser = useDeleteUser();
  const saving = updateUser.isPending || deleteUser.isPending;
  const [pending, setPending] = useState<PendingChange | null>(null);

  function confirm() {
    if (!pending) return;
    if (pending.kind === 'delete') {
      deleteUser.mutate(pending.user.id, {
        onSuccess: () => toast.success('Account deleted'),
        onError: (error) => toast.error(errorMessage(error)),
        onSettled: () => setPending(null),
      });
      return;
    }
    const input =
      pending.kind === 'role'
        ? { role: pending.role }
        : pending.kind === 'orgRole'
          ? { org_role: pending.orgRole }
          : { disabled: pending.disabled };
    updateUser.mutate(
      { id: pending.user.id, input },
      {
        onSuccess: () => toast.success('User updated'),
        onError: (error) => toast.error(errorMessage(error)),
        onSettled: () => setPending(null),
      },
    );
  }

  const text = pending ? describe(pending) : null;
  const dialog = (
    <AlertDialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{text?.title}</AlertDialogTitle>
          <AlertDialogDescription>{text?.body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={saving}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant={pending?.kind === 'delete' ? 'destructive' : 'default'}
            disabled={saving}
            onClick={(event) => {
              // Keep the dialog open until the request settles.
              event.preventDefault();
              confirm();
            }}
          >
            {saving ? (pending?.kind === 'delete' ? 'Deleting…' : 'Saving…') : text?.confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { saving, request: setPending, dialog };
}
