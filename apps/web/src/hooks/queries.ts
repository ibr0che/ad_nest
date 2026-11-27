import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { MAX_WAITING_LISTED } from '@adnest/shared';
import type {
  AdminInviteUserInput,
  CreateApprovalInput,
  DecideApprovalInput,
  UpdateOrganizationInput,
  UpdateProfileInput,
  CreateOrganizationInput,
  InviteMemberInput,
  UpdateMemberInput,
  UpdateUserInput,
} from '@adnest/shared';
import { api, type ApprovalListParams, type PageParams } from '@/lib/api';

export const queryKeys = {
  me: (userId: string) => ['me', userId] as const,
  orgMembers: (page: PageParams) => ['org', 'members', page] as const,
  orgActivity: (page: PageParams) => ['org', 'activity', page] as const,
  orgCampaigns: (page: PageParams) => ['org', 'campaigns', page] as const,
  orgCampaignDetails: (id: string) => ['org', 'campaign-details', id] as const,
  orgApprovals: (params: ApprovalListParams) => ['org', 'approvals', params] as const,
  orgAiSuggestions: ['org', 'ai-suggestions'] as const,
  orgAiConversation: ['org', 'ai-conversation'] as const,
  orgConnections: ['org', 'connections'] as const,
  orgProducts: (page: PageParams) => ['org', 'products', page] as const,
  adminOrganizations: (page: PageParams) => ['admin', 'organizations', page] as const,
  adminUsers: (page: PageParams) => ['admin', 'users', page] as const,
  adminAuditLog: (page: PageParams) => ['admin', 'audit-log', page] as const,
};

/** Queries under ['org'] that are costly or unrelated to most changes. */
const ORG_ON_REQUEST = ['ai-suggestions', 'ai-conversation', 'campaign-details'] as const;

/**
 * Refetches the organization's lists after a change. The AI chat and an open campaign's
 * live Google Ads figures are left alone unless the change names them in `also`.
 */
function refreshOrg(
  client: QueryClient,
  also: ReadonlyArray<(typeof ORG_ON_REQUEST)[number]> = [],
) {
  return client.invalidateQueries({
    predicate: ({ queryKey }) =>
      queryKey[0] === 'org' &&
      !ORG_ON_REQUEST.some((key) => key === queryKey[1] && !also.includes(key)),
  });
}

export function useMe(userId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.me(userId ?? 'anonymous'),
    queryFn: api.getMe,
    enabled: Boolean(userId),
  });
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

/**
 * Names for user ids, from the team list. Someone who is not on the team (any more)
 * is either a former member or AdNest staff; the page cannot tell which, so says so.
 * Still works, with that fallback for everyone, if the team list fails to load.
 */
export function useMemberNames() {
  const members = useOrgMembers({ limit: 100, offset: 0 });
  const team = members.data?.data ?? [];
  return {
    team,
    nameOf(id: string | null): string {
      if (!id) return '—';
      const member = team.find((candidate) => candidate.id === id);
      return member ? (member.full_name ?? member.email) : 'Support or a former member';
    },
  };
}

export function useOrgActivity(page: PageParams) {
  return useQuery({
    queryKey: queryKeys.orgActivity(page),
    queryFn: () => api.org.listActivity(page),
    placeholderData: keepPreviousData,
  });
}

export function useCampaigns(page: PageParams, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.orgCampaigns(page),
    queryFn: () => api.org.listCampaigns(page),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/**
 * One campaign with what Google Ads says about it right now. Each fetch asks Google, so
 * the answer is kept for five minutes and only asked for while a campaign is open.
 */
export function useCampaignDetails(id: string | null) {
  return useQuery({
    queryKey: queryKeys.orgCampaignDetails(id ?? 'none'),
    queryFn: () => api.org.getCampaignDetails(id!),
    enabled: id !== null,
    staleTime: 5 * 60 * 1000,
  });
}

export function useApprovals(params: ApprovalListParams) {
  return useQuery({
    queryKey: queryKeys.orgApprovals(params),
    queryFn: () => api.org.listApprovals(params),
    placeholderData: keepPreviousData,
  });
}

/**
 * The changes waiting for a decision, newest first. The Approvals page numbers them in this
 * order and the AI chat sends the same order with a request, so "number 3" means the same
 * change to both. One query, shared by the two.
 */
export function useWaitingApprovals() {
  return useApprovals({ state: 'pending', limit: MAX_WAITING_LISTED, offset: 0 });
}

export function useCreateApproval() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateApprovalInput) => api.org.createApproval(input),
    onSuccess: () => refreshOrg(client),
  });
}

/** Whether AI suggestions are available, which model answers, and the last review. */
export function useAiSuggestionStatus() {
  return useQuery({
    queryKey: queryKeys.orgAiSuggestions,
    queryFn: api.org.getSuggestionStatus,
  });
}

/** Asks the AI to review the campaigns; what it suggests joins the waiting requests. */
export function useSuggestApprovals() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.org.suggestApprovals(),
    onSuccess: () => refreshOrg(client, ['ai-suggestions']),
  });
}

/** The owner's recent typed requests to the AI and its answers. Owners only. */
export function useAiConversation(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.orgAiConversation,
    queryFn: api.org.listAiRequests,
    enabled,
  });
}

/** Sends a typed request to the AI; changes it proposes join the waiting requests. */
export function useAskAi() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ message, waiting }: { message: string; waiting?: string[] }) =>
      api.org.askAi(message, waiting),
    // A request can reject waiting changes as well as add them, so the lists refresh too.
    onSuccess: () => refreshOrg(client, ['ai-conversation']),
  });
}

export function useDecideApproval() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: DecideApprovalInput }) =>
      api.org.decideApproval(id, input),
    // Approving changes a campaign, so campaigns, approvals and activity all refresh.
    onSuccess: () => refreshOrg(client, ['campaign-details']),
  });
}

export function useConnections() {
  return useQuery({ queryKey: queryKeys.orgConnections, queryFn: api.org.listConnections });
}

export function useStartGoogleAds() {
  return useMutation({ mutationFn: () => api.org.startGoogleAds() });
}

export function useSelectGoogleAdsAccount() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (customerId: string) => api.org.selectGoogleAdsAccount(customerId),
    onSuccess: () => refreshOrg(client),
  });
}

export function useSyncGoogleAds() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.org.syncGoogleAds(),
    // Campaigns, the connection's last-synced time and the activity log all change.
    onSuccess: () => refreshOrg(client, ['campaign-details']),
    // A failed sync can mark the connection as needing attention.
    onError: () => client.invalidateQueries({ queryKey: ['org', 'connections'] }),
  });
}

export function useDisconnectGoogleAds() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.org.disconnectGoogleAds(),
    onSuccess: () => refreshOrg(client),
  });
}

export function useStartShopify() {
  return useMutation({ mutationFn: (shop: string) => api.org.startShopify(shop) });
}

export function useSyncShopify() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.org.syncShopify(),
    // Products, the connection's last-synced time and the activity log all change.
    onSuccess: () => refreshOrg(client),
    // A failed sync can mark the connection as needing attention.
    onError: () => client.invalidateQueries({ queryKey: ['org', 'connections'] }),
  });
}

export function useDisconnectShopify() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.org.disconnectShopify(),
    onSuccess: () => refreshOrg(client),
  });
}

export function useProducts(page: PageParams) {
  return useQuery({
    queryKey: queryKeys.orgProducts(page),
    queryFn: () => api.org.listProducts(page),
    placeholderData: keepPreviousData,
  });
}

export function useRemoveMember() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.org.removeMember(id),
    onSuccess: () => refreshOrg(client),
  });
}

/** The caller's own name is shown in /me, the team list and the admin user list. */
export function useUpdateProfile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateProfileInput) => api.updateMe(input),
    onSuccess: () =>
      Promise.all(
        ['me', 'org', 'admin'].map((key) => client.invalidateQueries({ queryKey: [key] })),
      ),
  });
}

export function useRenameOrganization() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateOrganizationInput) => api.updateOrg(input),
    onSuccess: () =>
      Promise.all([client.invalidateQueries({ queryKey: ['me'] }), refreshOrg(client)]),
  });
}

export function useLoadSampleCampaigns() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.admin.loadSampleCampaigns(id),
    // Loading samples writes an audit entry.
    onSuccess: () => client.invalidateQueries({ queryKey: ['admin'] }),
  });
}

export function useInviteMember() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: InviteMemberInput) => api.org.inviteMember(input),
    // Refreshes the team list and the activity log; the organization itself is unchanged.
    onSuccess: () => refreshOrg(client),
  });
}

export function useUpdateMember() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateMemberInput }) =>
      api.org.updateMember(id, input),
    onSuccess: () =>
      Promise.all([
        refreshOrg(client),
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
