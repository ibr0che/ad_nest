import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UpdateUserInput } from '@adnest/shared';
import { api, type PageParams } from '@/lib/api';

export const queryKeys = {
  me: (userId: string) => ['me', userId] as const,
  org: ['org'] as const,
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
