import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AdminInviteUserInput,
  CreateOrganizationInput,
  InviteMemberInput,
  UpdateBudgetSettingsInput,
  UpdateMemberInput,
  UpdateUserInput,
} from '@adnest/shared';
import { api, type PageParams } from '@/lib/api';

export const queryKeys = {
  me: (userId: string) => ['me', userId] as const,
  org: ['org'] as const,
  orgMembers: (page: PageParams) => ['org', 'members', page] as const,
  orgActivity: (page: PageParams) => ['org', 'activity', page] as const,
  orgBudget: ['org', 'budget'] as const,
  adminOrganizations: (page: PageParams) => ['admin', 'organizations', page] as const,
  adminUsers: (page: PageParams) => ['admin', 'users', page] as const,
  adminAuditLog: (page: PageParams) => ['admin', 'audit-log', page] as const,
};

export function useMe(userId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.me(userId ?? 'anonymous'),
    queryFn: api.getMe,
    enabled: Boolean(userId),
  });
}

export function useOrg() {
  return useQuery({ queryKey: queryKeys.org, queryFn: api.getOrg });
}

export function useAdminOrganizations(page: PageParams) {
  return useQuery({
    queryKey: queryKeys.adminOrganizations(page),
    queryFn: () => api.admin.listOrganizations(page),
    placeholderData: keepPreviousData,
  });
}

export function useAdminUsers(page: PageParams) {
  return useQuery({
    queryKey: queryKeys.adminUsers(page),
    queryFn: () => api.admin.listUsers(page),
    placeholderData: keepPreviousData,
  });
}

export function useAdminAuditLog(page: PageParams) {
  return useQuery({
    queryKey: queryKeys.adminAuditLog(page),
    queryFn: () => api.admin.listAuditLog(page),
    placeholderData: keepPreviousData,
  });
}

export function useUpdateUser() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateUserInput }) =>
      api.admin.updateUser(id, input),
    onSuccess: () => client.invalidateQueries({ queryKey: ['admin'] }),
  });
}

export function useOrgMembers(page: PageParams) {
  return useQuery({
    queryKey: queryKeys.orgMembers(page),
    queryFn: () => api.org.listMembers(page),
    placeholderData: keepPreviousData,
  });
}

export function useOrgActivity(page: PageParams) {
  return useQuery({
    queryKey: queryKeys.orgActivity(page),
    queryFn: () => api.org.listActivity(page),
    placeholderData: keepPreviousData,
  });
}

export function useBudget() {
  return useQuery({ queryKey: queryKeys.orgBudget, queryFn: api.org.getBudget });
}

export function useUpdateBudget() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateBudgetSettingsInput) => api.org.updateBudget(input),
    // Refreshes the budget and the activity log.
    onSuccess: () => client.invalidateQueries({ queryKey: ['org'] }),
  });
}

export function useInviteMember() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: InviteMemberInput) => api.org.inviteMember(input),
    // Refreshes the team list and the activity log; the organization itself is unchanged.
    onSuccess: () => client.invalidateQueries({ queryKey: ['org'] }),
  });
}

export function useUpdateMember() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateMemberInput }) =>
      api.org.updateMember(id, input),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ['org'] }),
        // The caller's own org role may have changed, which is part of /me.
        client.invalidateQueries({ queryKey: ['me'] }),
      ]),
  });
}

export function useCreateOrganization() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateOrganizationInput) => api.admin.createOrganization(input),
    onSuccess: () => client.invalidateQueries({ queryKey: ['admin'] }),
  });
}

export function useDeleteOrganization() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.admin.deleteOrganization(id),
    onSuccess: () => client.invalidateQueries({ queryKey: ['admin'] }),
  });
}

export function useInviteUser() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: AdminInviteUserInput) => api.admin.inviteUser(input),
    onSuccess: () => client.invalidateQueries({ queryKey: ['admin'] }),
  });
}
