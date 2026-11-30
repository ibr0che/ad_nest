import { useState } from 'react';
import { ShieldCheckIcon, UsersIcon } from '@/components/icons';
import { toast } from 'sonner';
import { ORG_ROLES, ROLES, type OrgRole, type Profile, type Role } from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { InviteUserForm } from '@/components/InviteUserForm';
import { Metric } from '@/components/Metric';
import { PageHeader } from '@/components/PageHeader';
import { PAGE_SIZE, Pagination } from '@/components/Pagination';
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
import {
  useAdminOrganizations,
  useAdminUsers,
  useInviteUser,
  useUpdateUser,
} from '@/hooks/queries';
import { errorMessage } from '@/lib/format';

const ROLE_LABELS: Record<Role, string> = { customer: 'Customer', admin: 'Admin' };
const ORG_ROLE_LABELS: Record<OrgRole, string> = { owner: 'Owner', member: 'Member' };

/** A change waiting for the admin to confirm. */
type PendingChange =
  | { kind: 'role'; user: Profile; role: Role }
  | { kind: 'orgRole'; user: Profile; orgRole: OrgRole }
  | { kind: 'access'; user: Profile; disabled: boolean };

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

export function UsersPage() {
  const { user: me } = useCurrentUser();
  const [offset, setOffset] = useState(0);
  const [pending, setPending] = useState<PendingChange | null>(null);

  const users = useAdminUsers({ limit: PAGE_SIZE, offset });
  // A wider, unpaginated pull just for the summary tiles, so "Admins" reflects every user
  // rather than only whichever page the table happens to be showing.
  const userStats = useAdminUsers({ limit: 100, offset: 0 });
  // Used only to show organization names; the table still works if this fails.
  const organizations = useAdminOrganizations({ limit: 100, offset: 0 });
  const updateUser = useUpdateUser();
  const inviteUser = useInviteUser();

  const organizationName = (id: string | null) =>
    id ? (organizations.data?.data.find((org) => org.id === id)?.name ?? 'Unknown') : '—';

  function confirm() {
    if (!pending) return;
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

  const dialog = pending ? describe(pending) : null;

  return (
    <>
      <PageHeader title="Users" />
      <div className="mb-6 grid gap-3 sm:grid-cols-2 sm:max-w-md">
        <Metric
          title="Total users"
          icon={<UsersIcon className="size-4" />}
          value={users.data?.total ?? 0}
          display={users.data ? undefined : '—'}
        />
        <Metric
          title="Admins"
          icon={<ShieldCheckIcon className="size-4" />}
          value={userStats.data?.data.filter((u) => u.role === 'admin').length ?? 0}
          display={userStats.data ? undefined : '—'}
        />
      </div>
      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Invite a user</CardTitle>
        </CardHeader>
        <CardContent>
          <InviteUserForm
            organizations={organizations.data?.data ?? []}
            onInvite={({ email, full_name, organization_id }) =>
              inviteUser.mutateAsync({ email, full_name, organization_id: organization_id ?? '' })
            }
          />
        </CardContent>
      </Card>
      <DataState
        query={users}
        isEmpty={(page) => page.data.length === 0}
        empty={{ title: 'No users yet', description: 'Users appear here once they are created.' }}
      >
        {(page) => (
          <>
            <div className="rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>User</TableHead>
                    <TableHead>Team role</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Access</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.data.map((user) => {
                    const isSelf = user.id === me.id;
                    const disabled = user.disabled_at !== null;
                    return (
                      <TableRow key={user.id}>
                        <TableCell>
                          <div className="font-medium">
                            {user.full_name ?? '—'}
                            {user.organization_id ? (
                              <span className="ml-1.5 font-normal text-muted-foreground">
                                ({organizationName(user.organization_id)})
                              </span>
                            ) : null}
                            {isSelf ? (
                              <span className="ml-2 text-xs font-normal text-muted-foreground">
                                (you)
                              </span>
                            ) : null}
                          </div>
                          <div className="text-xs text-muted-foreground">{user.email}</div>
                        </TableCell>
                        <TableCell>
                          {user.organization_id ? (
                            <Select
                              value={user.org_role}
                              disabled={updateUser.isPending}
                              onValueChange={(orgRole) => {
                                if (orgRole !== user.org_role) {
                                  setPending({
                                    kind: 'orgRole',
                                    user,
                                    orgRole: orgRole as OrgRole,
                                  });
                                }
                              }}
                            >
                              <SelectTrigger
                                size="sm"
                                className="w-28"
                                aria-label={`Team role for ${user.email}`}
                              >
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
                        <TableCell>
                          <Select
                            value={user.role}
                            disabled={isSelf || updateUser.isPending}
                            onValueChange={(role) => {
                              if (role !== user.role) {
                                setPending({ kind: 'role', user, role: role as Role });
                              }
                            }}
                          >
                            <SelectTrigger
                              size="sm"
                              className="w-32"
                              aria-label={`Role for ${user.email}`}
                            >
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
                        <TableCell>
                          <Badge variant={disabled ? 'destructive' : 'success'}>
                            {disabled ? 'Disabled' : 'Active'}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={isSelf || updateUser.isPending}
                            onClick={() =>
                              setPending({ kind: 'access', user, disabled: !disabled })
                            }
                          >
                            {disabled ? 'Restore' : 'Disable'}
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            <Pagination offset={offset} total={page.total} onChange={setOffset} />
          </>
        )}
      </DataState>

      <AlertDialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{dialog?.title}</AlertDialogTitle>
            <AlertDialogDescription>{dialog?.body}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={updateUser.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={updateUser.isPending}
              onClick={(event) => {
                // Keep the dialog open until the request settles.
                event.preventDefault();
                confirm();
              }}
            >
              {updateUser.isPending ? 'Saving…' : dialog?.confirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
