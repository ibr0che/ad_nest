import {
  keepPreviousData,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
  type MutationState,
  type QueryClient,
} from '@tanstack/react-query';
import { useEffect } from 'react';
import { MAX_WAITING_LISTED } from '@adnest/shared';
import type {
  AiChatSettings,
  AskAiInput,
  Campaign,
  CreateAiChatInput,
  UpdateAiChatInput,
  PerformancePeriod,
  Capability,
  UpdateAutopilotInput,
  UpdateApprovalEmailsInput,
  OAuthAuthorizeRequest,
  OAuthDecisionInput,
  UpdateSubscriptionInput,
  UpdateAiContextRecordingInput,
  CreateEntitlementOverrideInput,
  AdminInviteUserInput,
  CreateApprovalInput,
  DecideApprovalInput,
  UpdateOrganizationInput,
  UpdateProfileInput,
  CreateOrganizationInput,
  InviteMemberInput,
  UpdateMemberInput,
  UpdateUserInput,
  GenerateLandingPagesInput,
  GenerateCampaignPlanInput,
  UpdateCampaignPlanInput,
  UpdateBusinessProfileInput,
} from '@adnest/shared';
import { PAGE_SIZE } from '@/components/Pagination';
import { api, type ApprovalListParams, type PageParams } from '@/lib/api';

export const queryKeys = {
  me: (userId: string) => ['me', userId] as const,
  orgMembers: (page: PageParams) => ['org', 'members', page] as const,
  orgActivity: (page: PageParams) => ['org', 'activity', page] as const,
  orgCampaigns: (page: PageParams) => ['org', 'campaigns', page] as const,
  orgCampaignDetails: (id: string) => ['org', 'campaign-details', id] as const,
  orgApprovals: (params: ApprovalListParams) => ['org', 'approvals', params] as const,
  orgAiSuggestions: ['org', 'ai-suggestions'] as const,
  orgAiConversation: (chatId: string | null) => ['org', 'ai-conversation', chatId] as const,
  orgAiChats: ['org', 'ai-chats'] as const,
  orgConnections: ['org', 'connections'] as const,
  orgProducts: (page: PageParams) => ['org', 'products', page] as const,
  orgBusiness: ['org', 'business'] as const,
  orgBusinessProfile: ['org', 'business-profile'] as const,
  orgStripeRevenue: ['org', 'stripe-revenue'] as const,
  orgAttention: ['org', 'attention'] as const,
  orgAudit: ['org', 'audit'] as const,
  orgPerformance: (period: PerformancePeriod) => ['org', 'performance', period] as const,
  orgEntitlements: ['org', 'entitlements'] as const,
  orgAutopilot: ['org', 'autopilot'] as const,
  orgApprovalEmails: ['org', 'approval-emails'] as const,
  orgZapier: ['org', 'zapier'] as const,
  orgZapierEvents: (page: PageParams) => ['org', 'zapier-events', page] as const,
  oauthConsent: (request: OAuthAuthorizeRequest | null) => ['oauth-consent', request] as const,
  metaDataDeletion: (code: string) => ['meta-data-deletion', code] as const,
  orgLandingPages: ['org', 'landing-pages'] as const,
  orgCampaignPlans: ['org', 'campaign-plans'] as const,
  adminOrganizations: (page: PageParams) => ['admin', 'organizations', page] as const,
  adminUsers: (page: PageParams) => ['admin', 'users', page] as const,
  adminAuditLog: (page: PageParams) => ['admin', 'audit-log', page] as const,
  adminShopifyStores: (page: PageParams) => ['admin', 'shopify-stores', page] as const,
  adminAiUsage: (days: number) => ['admin', 'ai-usage', days] as const,
  adminBilling: (days: number) => ['admin', 'billing', days] as const,
  adminEntitlements: (organizationId: string) => ['admin', 'entitlements', organizationId] as const,
  adminAiContextRecording: (organizationId: string) =>
    ['admin', 'ai-context-recording', organizationId] as const,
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

/** How long after the workspace opens the other pages are fetched: the open page goes first. */
const PREFETCH_DELAY_MS = 300;
/** Data newer than this is not fetched again in the background: a page has just loaded it. */
const PREFETCH_FRESH_MS = 30_000;

/**
 * Fetches, in the background, what each workspace page opens with, so that clicking from
 * page to page shows the page at once instead of a loading state while the API answers.
 * Each entry must ask for exactly what its page asks for first (same key, same numbers),
 * otherwise the page fetches again and nothing is gained. The AI chat is left out on
 * purpose: it is only loaded on the Assistant page.
 */
export function usePrefetchWorkspace() {
  const client = useQueryClient();
  useEffect(() => {
    const firstPage = { limit: PAGE_SIZE, offset: 0 };
    const everything = { limit: 100, offset: 0 };
    const waiting = { state: 'pending' as const, limit: MAX_WAITING_LISTED, offset: 0 };
    const fewWaiting = { state: 'pending' as const, limit: 5, offset: 0 };
    const decided = { state: 'decided' as const, ...firstPage };
    const timer = setTimeout(() => {
      // prefetchQuery skips anything already loaded and fresh, and never throws.
      void client.prefetchQuery({
        queryKey: queryKeys.orgCampaigns(everything),
        queryFn: () => api.org.listCampaigns(everything),
        staleTime: PREFETCH_FRESH_MS,
      });
      void client.prefetchQuery({
        queryKey: queryKeys.orgApprovals(fewWaiting),
        queryFn: () => api.org.listApprovals(fewWaiting),
        staleTime: PREFETCH_FRESH_MS,
      });
      void client.prefetchQuery({
        queryKey: queryKeys.orgApprovals(waiting),
        queryFn: () => api.org.listApprovals(waiting),
        staleTime: PREFETCH_FRESH_MS,
      });
      void client.prefetchQuery({
        queryKey: queryKeys.orgApprovals(decided),
        queryFn: () => api.org.listApprovals(decided),
        staleTime: PREFETCH_FRESH_MS,
      });
      void client.prefetchQuery({
        queryKey: queryKeys.orgConnections,
        queryFn: api.org.listConnections,
        staleTime: PREFETCH_FRESH_MS,
      });
      void client.prefetchQuery({
        queryKey: queryKeys.orgProducts(firstPage),
        queryFn: () => api.org.listProducts(firstPage),
        staleTime: PREFETCH_FRESH_MS,
      });
      void client.prefetchQuery({
        queryKey: queryKeys.orgActivity(firstPage),
        queryFn: () => api.org.listActivity(firstPage),
        staleTime: PREFETCH_FRESH_MS,
      });
      void client.prefetchQuery({
        queryKey: queryKeys.orgMembers(everything),
        queryFn: () => api.org.listMembers(everything),
        staleTime: PREFETCH_FRESH_MS,
      });
    }, PREFETCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [client]);
}

/**
 * The same for the admin area: what its three pages open with, fetched in the background.
 * Each entry must match its page's first request exactly, as above.
 */
export function usePrefetchAdmin() {
  const client = useQueryClient();
  useEffect(() => {
    const firstPage = { limit: PAGE_SIZE, offset: 0 };
    const everything = { limit: 100, offset: 0 };
    const timer = setTimeout(() => {
      for (const page of [firstPage, everything]) {
        void client.prefetchQuery({
          queryKey: queryKeys.adminOrganizations(page),
          queryFn: () => api.admin.listOrganizations(page),
          staleTime: PREFETCH_FRESH_MS,
        });
        void client.prefetchQuery({
          queryKey: queryKeys.adminUsers(page),
          queryFn: () => api.admin.listUsers(page),
          staleTime: PREFETCH_FRESH_MS,
        });
      }
      void client.prefetchQuery({
        queryKey: queryKeys.adminAuditLog(firstPage),
        queryFn: () => api.admin.listAuditLog(firstPage),
        staleTime: PREFETCH_FRESH_MS,
      });
    }, PREFETCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [client]);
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

/** Every Shopify store address an organization has connected. Admins only. */
export function useAdminShopifyStores(page: PageParams) {
  return useQuery({
    queryKey: queryKeys.adminShopifyStores(page),
    queryFn: () => api.admin.listShopifyStores(page),
    placeholderData: keepPreviousData,
  });
}

/** Every organization's use of the AI over the last `days` days. Admins only. */
export function useAdminAiUsage(days: number) {
  return useQuery({
    queryKey: queryKeys.adminAiUsage(days),
    queryFn: () => api.admin.getAiUsage(days),
  });
}

/** One organization's subscription row, its exceptions and what they add up to. */
export function useAdminEntitlements(organizationId: string) {
  return useQuery({
    queryKey: queryKeys.adminEntitlements(organizationId),
    queryFn: () => api.admin.getEntitlements(organizationId),
  });
}

export function useAdminAiContextRecording(organizationId: string) {
  return useQuery({
    queryKey: queryKeys.adminAiContextRecording(organizationId),
    queryFn: () => api.admin.getAiContextRecording(organizationId),
  });
}

export function useSetAiContextRecording(organizationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateAiContextRecordingInput) =>
      api.admin.setAiContextRecording(organizationId, input),
    onSuccess: (data) =>
      client.setQueryData(queryKeys.adminAiContextRecording(organizationId), data),
  });
}

export function useSetSubscription(organizationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateSubscriptionInput) =>
      api.admin.setSubscription(organizationId, input),
    onSuccess: () => client.invalidateQueries({ queryKey: ['admin'] }),
  });
}

export function useAddEntitlementOverride(organizationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateEntitlementOverrideInput) =>
      api.admin.addEntitlementOverride(organizationId, input),
    onSuccess: () => client.invalidateQueries({ queryKey: ['admin'] }),
  });
}

export function useRemoveEntitlementOverride(organizationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (overrideId: string) =>
      api.admin.removeEntitlementOverride(organizationId, overrideId),
    onSuccess: () => client.invalidateQueries({ queryKey: ['admin'] }),
  });
}

/** Admin: billing, usage and AI cost over the last `days`. */
export function useAdminBilling(days: number) {
  return useQuery({
    queryKey: queryKeys.adminBilling(days),
    queryFn: () => api.admin.getBilling(days),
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

export function useDeleteUser() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.admin.deleteUser(id),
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
 * Names for user ids, from the team list. Someone who is not on the team (any more) is AdNest
 * staff or a former member: the Activity list says which (`actor_kind`, from the API), and
 * otherwise it is a former member (staff never propose or decide changes). Still works if the
 * team list fails to load.
 */
export function useMemberNames() {
  const members = useOrgMembers({ limit: 100, offset: 0 });
  const team = members.data?.data ?? [];
  return {
    team,
    nameOf(id: string | null, kind?: 'admin' | 'former_member' | null): string {
      if (!id) return '—';
      if (kind === 'admin') return 'Admin';
      const member = team.find((candidate) => candidate.id === id);
      if (member) return member.full_name ?? member.email;
      return members.isSuccess || kind === 'former_member' ? 'Former member' : 'Someone';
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
 * The campaigns after the first `fetched` of `total`, read a full page at a time. Only an
 * organization with more campaigns than one request returns needs it (the Campaigns page
 * groups every campaign by status, so it needs them all).
 */
export function useCampaignsBeyond(fetched: number, total: number) {
  return useQuery({
    queryKey: ['org', 'campaigns', 'beyond', fetched, total] as const,
    queryFn: async () => {
      const rows: Campaign[] = [];
      for (let offset = fetched; offset < total; offset += fetched) {
        const page = await api.org.listCampaigns({ limit: fetched, offset });
        rows.push(...page.data);
        if (page.data.length === 0) break;
      }
      return rows;
    },
    enabled: total > fetched,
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
 * The changes waiting for a decision, newest first. The Campaigns page numbers them in this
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

/** Whether AI suggestions are available, and which model answers. */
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
    mutationFn: (chatId: string) => api.org.suggestApprovals(chatId),
    // The lists refresh behind the review, which is shown as soon as it arrives.
    onSuccess: () => {
      void refreshOrg(client, ['ai-conversation']);
    },
  });
}

/** What was said in one chat; nothing is fetched while there is none. Owners only. */
export function useAiConversation(chatId: string | null) {
  return useQuery({
    queryKey: queryKeys.orgAiConversation(chatId),
    queryFn: () => api.org.listAiRequests(chatId!),
    enabled: chatId !== null,
  });
}

/** The organization's chats and folders, archived chats included. Owners only. */
export function useAiChats() {
  return useQuery({ queryKey: queryKeys.orgAiChats, queryFn: api.org.listAiChats });
}

/** What changing the chats or folders changes: their list and the activity log. */
function refreshChats(client: QueryClient) {
  return Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.orgAiChats }),
    client.invalidateQueries({ queryKey: ['org', 'activity'] }),
  ]);
}

/** Starts a chat, named after its first request. The list refreshes behind it. */
export function useCreateAiChat() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateAiChatInput) => api.org.createAiChat(input),
    onSuccess: () => {
      void refreshChats(client);
    },
  });
}

/** Moves a chat to a folder, archives it or brings it back. */
export function useUpdateAiChat() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateAiChatInput }) =>
      api.org.updateAiChat(id, input),
    onSuccess: () => refreshChats(client),
  });
}

/** Creates a folder, or renames the one with `id`. */
export function useSaveAiChatFolder() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name }: { id?: string; name: string }) =>
      id ? api.org.renameAiChatFolder(id, name) : api.org.createAiChatFolder(name),
    onSuccess: () => refreshChats(client),
  });
}

/** Deletes a folder; its chats are kept. */
export function useDeleteAiChatFolder() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.org.deleteAiChatFolder(id),
    onSuccess: () => refreshChats(client),
  });
}

/** Gives each folder a memory of its own, or lets all chats share one. Owners only. */
export function useSaveAiChatSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: AiChatSettings) => api.org.saveAiChatSettings(input),
    onSuccess: () => refreshChats(client),
  });
}

/** The AI forgets everything said so far, in every chat. Owners only. */
export function useForgetAiChats() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.org.forgetAiChats(),
    onSuccess: () => refreshChats(client),
  });
}

/** Sends a typed request to the AI; changes it proposes join the waiting requests. */
export function useAskAi() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: AskAiInput) => api.org.askAi(input),
    // A request can reject waiting changes as well as add them, so the lists refresh too,
    // behind the answer: the chat shows the answer as soon as it arrives, without waiting for
    // every list to be fetched again.
    onSuccess: () => {
      void refreshOrg(client, ['ai-conversation']);
    },
  });
}

type DecideApprovalVariables = { id: string; input: DecideApprovalInput };
const decideApprovalKey = ['decide-approval'] as const;

/**
 * Decisions share one `scope`, so TanStack sends them first in, first out, one at a time. The
 * queue lives in the query client: it carries on when the owner opens another page.
 */
export function useDecideApproval() {
  const client = useQueryClient();
  return useMutation({
    mutationKey: decideApprovalKey,
    scope: { id: 'decide-approval' },
    mutationFn: ({ id, input }: DecideApprovalVariables) => api.org.decideApproval(id, input),
    // Approving changes a campaign, so campaigns, approvals and activity all refresh: once,
    // after the last decision in the queue (this one still counts as running here).
    onSettled: () =>
      client.isMutating({ mutationKey: decideApprovalKey }) === 1
        ? refreshOrg(client, ['campaign-details'])
        : undefined,
  });
}

/** Where a decision is: waiting its turn, being sent, or answered but still in the old list. */
export type QueuedDecision = {
  decision: DecideApprovalInput['decision'];
  state: 'waiting' | 'sending' | 'done';
};

/** The decisions made in this tab, by request id. A failed one is left out: it can be retried. */
export function useDecisionQueue(): ReadonlyMap<string, QueuedDecision> {
  const decisions = useMutationState({
    filters: { mutationKey: decideApprovalKey },
    select: (mutation) =>
      mutation.state as MutationState<unknown, Error, DecideApprovalVariables | undefined>,
  });
  return new Map(
    decisions.flatMap(({ status, isPaused, variables }) =>
      variables && (status === 'pending' || status === 'success')
        ? [
            [
              variables.id,
              {
                decision: variables.input.decision,
                state: status === 'success' ? 'done' : isPaused ? 'waiting' : 'sending',
              },
            ] as const,
          ]
        : [],
    ),
  );
}

export function useConnections() {
  return useQuery({ queryKey: queryKeys.orgConnections, queryFn: api.org.listConnections });
}

/** Finishes a connection after the provider sent the browser back; the lists then refresh. */
export function useFinishConnection() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (ticket: string) => api.org.finishConnection(ticket),
    onSuccess: () => refreshOrg(client),
  });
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

export function useStartTikTok() {
  return useMutation({ mutationFn: () => api.org.startTikTok() });
}

export function useDisconnectTikTok() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.org.disconnectTikTok(),
    onSuccess: () => refreshOrg(client),
  });
}

export function useStartMeta() {
  return useMutation({ mutationFn: () => api.org.startMeta() });
}

/** The organization's Meta connection: chosen account, token expiry, last read, last error. */
export function useMetaStatus(enabled = true) {
  return useQuery({
    queryKey: ['org', 'meta', 'status'],
    queryFn: () => api.org.metaStatus(),
    enabled,
  });
}

/**
 * The ad accounts the owner's Meta sign-in reaches. Read live from Meta, so only fetched
 * when asked for (`enabled`), and kept outside the 'org' keys that every change refreshes.
 */
export function useMetaAccounts(enabled: boolean) {
  return useQuery({
    queryKey: ['meta-accounts'],
    queryFn: () => api.org.metaAccounts(),
    enabled,
    staleTime: 60_000,
  });
}

export function useSelectMetaAccount() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (adAccountId: string) => api.org.selectMetaAccount(adAccountId),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['meta-accounts'] });
      return refreshOrg(client);
    },
  });
}

/** Reads the chosen account's campaigns from Meta now; the last-read time changes. */
export function useReadMetaCampaigns() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.org.metaCampaigns(),
    // The last read time, or the error Meta gave, changes either way.
    onSettled: () => refreshOrg(client),
  });
}

export function useDisconnectMeta() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.org.disconnectMeta(),
    onSuccess: () => {
      client.removeQueries({ queryKey: ['meta-accounts'] });
      return refreshOrg(client);
    },
  });
}

export function useStartStripe() {
  return useMutation({ mutationFn: () => api.org.startStripe() });
}

export function useSyncStripe() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.org.syncStripe(),
    // The figures, the connection's last-synced time and the activity log all change.
    onSuccess: () => refreshOrg(client),
    // A failed sync can mark the connection as needing attention.
    onError: () => client.invalidateQueries({ queryKey: ['org', 'connections'] }),
  });
}

export function useDisconnectStripe() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.org.disconnectStripe(),
    onSuccess: () => refreshOrg(client),
  });
}

/** What the organization's Stripe account took in over the last 30 days (from AdNest's copy). */
export function useStripeRevenue() {
  return useQuery({
    queryKey: queryKeys.orgStripeRevenue,
    queryFn: () => api.org.stripeRevenue(),
  });
}

/** The store's sales, costs and stock, and ad spend, over the last 30 days (from AdNest's copies). */
export function useBusinessSummary() {
  return useQuery({ queryKey: queryKeys.orgBusiness, queryFn: () => api.org.getBusiness() });
}

/** The account audit: what most affects the business in Google Ads, most important first. */
export function useAccountAudit() {
  return useQuery({ queryKey: queryKeys.orgAudit, queryFn: () => api.org.getAudit() });
}

/** Campaign figures by day, week or month, from AdNest's synced copy. */
export function useCampaignPerformance(period: PerformancePeriod) {
  return useQuery({
    queryKey: queryKeys.orgPerformance(period),
    queryFn: () => api.org.getPerformance(period),
    placeholderData: keepPreviousData,
  });
}

/**
 * Whether the organization's plan includes every capability (undefined while loading). For
 * what to show only: the API checks every action itself.
 */
export function usePlanAllows(...capabilities: Capability[]): boolean | undefined {
  const plan = useEntitlements();
  if (!plan.data) return undefined;
  return capabilities.every((c) => plan.data.capabilities.includes(c));
}

/** A Meta data deletion request's status (public; no sign-in). Not retried: 404 is an answer. */
export function useMetaDataDeletionStatus(code: string | null) {
  return useQuery({
    queryKey: queryKeys.metaDataDeletion(code ?? ''),
    queryFn: () => api.metaDataDeletionStatus(code ?? ''),
    enabled: code !== null,
    retry: false,
  });
}

/** The organization's Autopilot limits and whether its plan includes Autopilot. */
export function useAutopilot() {
  return useQuery({ queryKey: queryKeys.orgAutopilot, queryFn: () => api.org.getAutopilot() });
}

export function useUpdateAutopilot() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateAutopilotInput) => api.org.updateAutopilot(input),
    onSuccess: (status) => client.setQueryData(queryKeys.orgAutopilot, status),
  });
}

export function useApprovalEmails() {
  return useQuery({
    queryKey: queryKeys.orgApprovalEmails,
    queryFn: () => api.org.getApprovalEmails(),
  });
}

export function useUpdateApprovalEmails() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateApprovalEmailsInput) => api.org.updateApprovalEmails(input),
    onSuccess: (status) => client.setQueryData(queryKeys.orgApprovalEmails, status),
  });
}

/** Zapier's connections, when an event last arrived and what arrived lately. */
export function useZapier() {
  return useQuery({ queryKey: queryKeys.orgZapier, queryFn: () => api.org.getZapierStatus() });
}

/** The events other tools sent through Zapier, newest first. */
export function useZapierEvents(page: PageParams) {
  return useQuery({
    queryKey: queryKeys.orgZapierEvents(page),
    queryFn: () => api.org.listZapierEvents(page),
    placeholderData: keepPreviousData,
  });
}

/** Ends one connection Zapier made; the events already received stay. */
export function useRevokeZapierGrant() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.org.revokeZapierGrant(id),
    onSuccess: () => refreshOrg(client),
  });
}

/** Ends every connection; the events already received stay. */
export function useDisconnectZapier() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.org.disconnectZapier(),
    onSuccess: () => refreshOrg(client),
  });
}

/**
 * What a tool asking to connect (Zapier) is asking for, for the consent page. Asked fresh
 * every time the page opens and never shared between two different requests: the request
 * is the key, and nothing is kept once the page is left.
 */
export function useOAuthConsent(request: OAuthAuthorizeRequest | null) {
  return useQuery({
    queryKey: queryKeys.oauthConsent(request),
    queryFn: () => api.org.getOAuthConsent(request!),
    enabled: request !== null,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

/** Allow or deny. The caller sends the browser where the answer says. */
export function useDecideOAuth() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: OAuthDecisionInput) => api.org.decideOAuth(input),
    onSuccess: () => refreshOrg(client),
  });
}

/** The organization's plan, what it includes and how much of each limit is used. */
export function useEntitlements() {
  return useQuery({
    queryKey: queryKeys.orgEntitlements,
    queryFn: () => api.org.getEntitlements(),
    // Shared by every component that asks: one request per minute at most while moving
    // between pages. Changes the app makes refresh it at once (refreshOrg).
    staleTime: 60_000,
  });
}

/** What the owner told AdNest about the business, what the store shows, and what is missing. */
export function useBusinessProfile() {
  return useQuery({
    queryKey: queryKeys.orgBusinessProfile,
    queryFn: () => api.org.getBusinessProfile(),
  });
}

export function useUpdateBusinessProfile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateBusinessProfileInput) => api.org.updateBusinessProfile(input),
    onSuccess: (saved) => {
      client.setQueryData(queryKeys.orgBusinessProfile, saved);
      return client.invalidateQueries({ queryKey: ['org', 'activity'] });
    },
  });
}

/** Reads the saved website once so the AI knows the business. */
export function useReadBusinessWebsite() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.org.readBusinessWebsite(),
    onSuccess: (saved) => {
      client.setQueryData(queryKeys.orgBusinessProfile, saved);
      return client.invalidateQueries({ queryKey: ['org', 'activity'] });
    },
  });
}

/** The organization's campaign plans that are not discarded, newest first. */
export function useCampaignPlans() {
  return useQuery({
    queryKey: queryKeys.orgCampaignPlans,
    queryFn: () => api.org.listCampaignPlans(),
  });
}

export function useGenerateCampaignPlan() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: GenerateCampaignPlanInput) => api.org.generateCampaignPlan(input),
    // A plan that passes every check is sent for approval at once: the approvals change too.
    // The rest of the workspace refreshes behind the answer, which is shown without waiting.
    onSuccess: () => {
      void refreshOrg(client);
    },
  });
}

export function useEditCampaignPlan() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateCampaignPlanInput }) =>
      api.org.editCampaignPlan(id, input),
    // Changing a plan that waits for approval withdraws its request: the approvals change too.
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.orgCampaignPlans }),
        refreshOrg(client),
      ]),
  });
}

/** Asks for the plan to be created in Google Ads, paused: a request waiting for approval. */
export function useProposeCampaignPlan() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.org.proposeCampaignPlan(id),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.orgCampaignPlans }),
        refreshOrg(client),
      ]),
  });
}

export function useDiscardCampaignPlan() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.org.discardCampaignPlan(id),
    // A plan waiting for approval has its request rejected too: the approvals change.
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.orgCampaignPlans }),
        refreshOrg(client),
      ]),
  });
}

/** The organization's landing page ideas, each built for preview. */
export function useLandingPages() {
  return useQuery({
    queryKey: queryKeys.orgLandingPages,
    queryFn: () => api.org.listLandingPages(),
  });
}

export function useGenerateLandingPages() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: GenerateLandingPagesInput) => api.org.generateLandingPages(input),
    // The pages written are in the answer; the lists refresh behind it.
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.orgLandingPages });
      void client.invalidateQueries({ queryKey: ['org', 'activity'] });
    },
  });
}

/**
 * Serves a landing page from a temporary sandbox and returns its address. Changes nothing in
 * AdNest's data, so nothing is refreshed.
 */
export function usePreviewLandingPage() {
  return useMutation({ mutationFn: (id: string) => api.org.previewLandingPage(id) });
}

export function useDiscardLandingPage() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.org.discardLandingPage(id),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.orgLandingPages }),
        client.invalidateQueries({ queryKey: ['org', 'activity'] }),
      ]),
  });
}

/** What needs attention, worked out by the API from AdNest's copies. */
export function useAttention() {
  return useQuery({ queryKey: queryKeys.orgAttention, queryFn: () => api.org.getAttention() });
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

/** Everywhere a profile shows: the signed-in person, their team, the admin lists. */
const refreshProfiles = (client: QueryClient) =>
  Promise.all(['me', 'org', 'admin'].map((key) => client.invalidateQueries({ queryKey: [key] })));

export function useSetAvatar() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (picture: Blob) => api.setAvatar(picture),
    onSuccess: () => refreshProfiles(client),
  });
}

export function useRemoveAvatar() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.removeAvatar(),
    onSuccess: () => refreshProfiles(client),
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

export function useRemoveSampleCampaigns() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.admin.removeSampleCampaigns(id),
    // Removing samples writes an audit entry.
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
