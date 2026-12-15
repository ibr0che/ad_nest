import { z } from 'zod';
import {
  apiErrorSchema,
  metaAccountsResponseSchema,
  metaCampaignsResponseSchema,
  metaDataDeletionStatusSchema,
  metaStatusSchema,
  landingPageListSchema,
  landingPagePreviewSchema,
  generateLandingPagesResponseSchema,
  campaignPlanSchema,
  campaignPlanListSchema,
  type GenerateCampaignPlanInput,
  type UpdateCampaignPlanInput,
  discardedLandingPageSchema as discardedSchema,
  type GenerateLandingPagesInput,
  aiUsageSchema,
  billingOverviewSchema,
  autopilotStatusSchema,
  type UpdateAutopilotInput,
  approvalEmailStatusSchema,
  type UpdateApprovalEmailsInput,
  zapierStatusSchema,
  externalEventPageSchema,
  oauthConsentSchema,
  oauthDecisionResultSchema,
  type OAuthAuthorizeRequest,
  type OAuthDecisionInput,
  attentionSchema,
  entitlementsSchema,
  adminEntitlementsSchema,
  aiContextRecordingSchema,
  type UpdateAiContextRecordingInput,
  entitlementOverrideSchema,
  type UpdateSubscriptionInput,
  type CreateEntitlementOverrideInput,
  accountAuditSchema,
  campaignPerformanceSchema,
  type PerformancePeriod,
  businessSummarySchema,
  businessProfileResponseSchema,
  type UpdateBusinessProfileInput,
  aiAnswerResponseSchema,
  aiConversationSchema,
  aiChatListSchema,
  aiChatSchema,
  aiChatFolderSchema,
  aiChatSettingsSchema,
  aiChatsForgottenSchema,
  type AiChatSettings,
  type AskAiInput,
  type CreateAiChatInput,
  type UpdateAiChatInput,
  aiSuggestionStatusSchema,
  aiSuggestionsResponseSchema,
  approvalListItemSchema,
  approvalRequestSchema,
  campaignDetailsSchema,
  campaignSchema,
  connectionSchema,
  connectionsResponseSchema,
  startConnectionResponseSchema,
  connectFinishResponseSchema,
  productListItemSchema,
  stripeRevenueResponseSchema,
  syncResponseSchema,
  sampleCampaignsResponseSchema,
  removeSampleCampaignsResponseSchema,
  auditLogEntrySchema,
  shopifyStoreLogEntrySchema,
  listResponseSchema,
  meResponseSchema,
  organizationSchema,
  profileSchema,
  type AdminInviteUserInput,
  type CreateApprovalInput,
  type DecideApprovalInput,
  type UpdateOrganizationInput,
  type UpdateProfileInput,
  type CreateOrganizationInput,
  type InviteMemberInput,
  type UpdateMemberInput,
  type UpdateUserInput,
} from '@adnest/shared';
import { env } from '@/config/env';
import { supabase } from './supabase';

/** An error response from the API, or a failure to reach it. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export type TokenProvider = () => Promise<string | null>;
export type PageParams = { limit: number; offset: number };
export type ApprovalListParams = PageParams & { state?: 'pending' | 'decided' };

const supabaseToken: TokenProvider = async () => {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
};

/** Leaves out what was not given, so an absent value is not sent as "undefined". */
function definedOnly(values: Record<string, string | undefined>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

/** Builds the typed API client. Dependencies are injectable for tests. */
export function createApiClient(options: {
  baseUrl: string;
  getToken: TokenProvider;
  fetch?: typeof fetch;
}) {
  const doFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));

  type Init = {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    /** A file sent as it is, with its own type (a profile picture), instead of JSON. */
    file?: Blob;
    query?: Record<string, string | number>;
    /** A public endpoint: sent without signing in (and without the token when signed in). */
    public?: boolean;
  };

  /** Sends the request and returns the parsed JSON body (null when there is none). */
  async function send(path: string, init: Init): Promise<{ status: number; payload: unknown }> {
    const token = init.public ? null : await options.getToken();
    if (!token && !init.public) throw new ApiError(401, 'unauthorized', 'You are not signed in');

    const url = new URL(`${options.baseUrl}/api/v1${path}`);
    for (const [key, value] of Object.entries(init.query ?? {})) {
      url.searchParams.set(key, String(value));
    }

    let response: Response;
    try {
      response = await doFetch(url, {
        method: init.method ?? 'GET',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(init.file
            ? { 'Content-Type': init.file.type }
            : init.body !== undefined
              ? { 'Content-Type': 'application/json' }
              : {}),
        },
        body: init.file ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined),
      });
    } catch {
      throw new ApiError(0, 'network_error', 'Could not reach the server. Check your connection.');
    }

    const payload: unknown = await response.json().catch(() => null);

    if (!response.ok) {
      const parsed = apiErrorSchema.safeParse(payload);
      throw parsed.success
        ? new ApiError(response.status, parsed.data.error.code, parsed.data.error.message)
        : new ApiError(response.status, 'unknown_error', 'Something went wrong');
    }
    return { status: response.status, payload };
  }

  async function request<S extends z.ZodType>(
    path: string,
    schema: S,
    init: Init = {},
  ): Promise<z.infer<S>> {
    const { status, payload } = await send(path, init);
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new ApiError(status, 'invalid_response', 'The server sent an unexpected response');
    }
    return parsed.data;
  }

  /** For endpoints that answer 204 No Content. */
  async function requestEmpty(path: string, init: Init): Promise<void> {
    await send(path, init);
  }

  return {
    getMe: () => request('/me', meResponseSchema),
    updateMe: (input: UpdateProfileInput) =>
      request('/me', profileSchema, { method: 'PATCH', body: input }),
    /** `picture`: a PNG, JPEG or WebP file (see lib/avatar.ts, which makes one). */
    setAvatar: (picture: Blob) =>
      request('/me/avatar', profileSchema, { method: 'PUT', file: picture }),
    removeAvatar: () => request('/me/avatar', profileSchema, { method: 'DELETE' }),
    getOrg: () => request('/org', organizationSchema),
    updateOrg: (input: UpdateOrganizationInput) =>
      request('/org', organizationSchema, { method: 'PATCH', body: input }),
    org: {
      listMembers: (page: PageParams) =>
        request('/org/members', listResponseSchema(profileSchema), { query: page }),
      inviteMember: (input: InviteMemberInput) =>
        request('/org/members/invite', profileSchema, { method: 'POST', body: input }),
      updateMember: (id: string, input: UpdateMemberInput) =>
        request(`/org/members/${encodeURIComponent(id)}`, profileSchema, {
          method: 'PATCH',
          body: input,
        }),
      listActivity: (page: PageParams) =>
        request('/org/activity', listResponseSchema(auditLogEntrySchema), { query: page }),
      removeMember: (id: string) =>
        requestEmpty(`/org/members/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      listCampaigns: (page: PageParams) =>
        request('/org/campaigns', listResponseSchema(campaignSchema), { query: page }),
      getCampaignDetails: (id: string) =>
        request(`/org/campaigns/${encodeURIComponent(id)}/details`, campaignDetailsSchema),
      listApprovals: (params: ApprovalListParams) =>
        request('/org/approvals', listResponseSchema(approvalListItemSchema), { query: params }),
      createApproval: (input: CreateApprovalInput) =>
        request('/org/approvals', approvalRequestSchema, { method: 'POST', body: input }),
      getSuggestionStatus: () => request('/org/approvals/suggest', aiSuggestionStatusSchema),
      suggestApprovals: (chatId: string) =>
        request('/org/approvals/suggest', aiSuggestionsResponseSchema, {
          method: 'POST',
          body: { chat_id: chatId },
        }),
      listAiChats: () => request('/org/ai-chats', aiChatListSchema),
      createAiChat: (input: CreateAiChatInput) =>
        request('/org/ai-chats', aiChatSchema, { method: 'POST', body: input }),
      /** What was said in one chat. */
      listAiRequests: (chatId: string) =>
        request(`/org/ai-chats/${encodeURIComponent(chatId)}`, aiConversationSchema),
      /** Moves a chat to a folder, archives it or brings it back. */
      updateAiChat: (id: string, input: UpdateAiChatInput) =>
        request(`/org/ai-chats/${encodeURIComponent(id)}`, aiChatSchema, {
          method: 'PATCH',
          body: input,
        }),
      createAiChatFolder: (name: string) =>
        request('/org/ai-chat-folders', aiChatFolderSchema, { method: 'POST', body: { name } }),
      renameAiChatFolder: (id: string, name: string) =>
        request(`/org/ai-chat-folders/${encodeURIComponent(id)}`, aiChatFolderSchema, {
          method: 'PATCH',
          body: { name },
        }),
      /** Deletes a folder; its chats are kept, in no folder. */
      deleteAiChatFolder: (id: string) =>
        requestEmpty(`/org/ai-chat-folders/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      /** Whether each folder has a memory of its own. */
      saveAiChatSettings: (input: AiChatSettings) =>
        request('/org/ai-chat/settings', aiChatSettingsSchema, { method: 'PUT', body: input }),
      /** The AI no longer remembers anything said so far, in any chat. */
      forgetAiChats: () =>
        request('/org/ai-chat/saved', aiChatsForgottenSchema, { method: 'DELETE' }),
      /** `waiting`: the ids of the waiting requests in the order the page numbers them. */
      askAi: (input: AskAiInput) =>
        request('/org/approvals/ask', aiAnswerResponseSchema, { method: 'POST', body: input }),
      decideApproval: (id: string, input: DecideApprovalInput) =>
        request(`/org/approvals/${encodeURIComponent(id)}/decision`, approvalRequestSchema, {
          method: 'POST',
          body: input,
        }),
      listConnections: () => request('/org/connections', connectionsResponseSchema),
      /** Finishes a Google Ads, Shopify, TikTok, Meta or Stripe connection with the ticket the provider's redirect left. */
      finishConnection: (ticket: string) =>
        request('/org/connections/finish', connectFinishResponseSchema, {
          method: 'POST',
          body: { ticket },
        }),
      startGoogleAds: () =>
        request('/org/connections/google_ads/start', startConnectionResponseSchema, {
          method: 'POST',
        }),
      selectGoogleAdsAccount: (customerId: string) =>
        request('/org/connections/google_ads/account', connectionSchema, {
          method: 'PUT',
          body: { customer_id: customerId },
        }),
      startShopify: (shop: string) =>
        request('/org/connections/shopify/start', startConnectionResponseSchema, {
          method: 'POST',
          body: { shop },
        }),
      syncShopify: () =>
        request('/org/connections/shopify/sync', syncResponseSchema, { method: 'POST' }),
      disconnectShopify: () => requestEmpty('/org/connections/shopify', { method: 'DELETE' }),
      /** TikTok's authorization page for this owner; the browser is then sent there. */
      startTikTok: () => request('/tiktok/connect', startConnectionResponseSchema),
      disconnectTikTok: () => requestEmpty('/tiktok/disconnect', { method: 'POST' }),
      /** Meta's login dialog for this owner; the browser is then sent there. */
      startMeta: () => request('/integrations/meta/connect', startConnectionResponseSchema),
      metaStatus: () => request('/integrations/meta/status', metaStatusSchema),
      /** Read live from Meta: every ad account the owner's sign-in reaches. */
      metaAccounts: () => request('/integrations/meta/accounts', metaAccountsResponseSchema),
      selectMetaAccount: (adAccountId: string) =>
        request('/integrations/meta/select-account', metaStatusSchema, {
          method: 'POST',
          body: { ad_account_id: adAccountId },
        }),
      /** Read live from Meta: the chosen ad account's campaigns. */
      metaCampaigns: () => request('/meta/campaigns', metaCampaignsResponseSchema),
      disconnectMeta: () => requestEmpty('/integrations/meta/disconnect', { method: 'DELETE' }),
      /** Stripe's own page for this owner; the browser is then sent there. */
      startStripe: () => request('/integrations/stripe/connect', startConnectionResponseSchema),
      syncStripe: () =>
        request('/integrations/stripe/sync', syncResponseSchema, { method: 'POST' }),
      disconnectStripe: () => requestEmpty('/integrations/stripe/disconnect', { method: 'POST' }),
      /** The last 30 days' figures, from AdNest's copy. */
      stripeRevenue: () => request('/integrations/stripe/revenue', stripeRevenueResponseSchema),
      listProducts: (page: PageParams) =>
        request('/org/products', listResponseSchema(productListItemSchema), { query: page }),
      getBusiness: () => request('/org/business', businessSummarySchema),
      getBusinessProfile: () => request('/org/business-profile', businessProfileResponseSchema),
      updateBusinessProfile: (input: UpdateBusinessProfileInput) =>
        request('/org/business-profile', businessProfileResponseSchema, {
          method: 'PUT',
          body: input,
        }),
      readBusinessWebsite: () =>
        request('/org/business-profile/website', businessProfileResponseSchema, {
          method: 'POST',
        }),
      getAttention: () => request('/org/attention', attentionSchema),
      getAudit: () => request('/org/audit', accountAuditSchema),
      getPerformance: (period: PerformancePeriod) =>
        request('/org/performance', campaignPerformanceSchema, { query: { period } }),
      getEntitlements: () => request('/org/entitlements', entitlementsSchema),
      getAutopilot: () => request('/org/autopilot', autopilotStatusSchema),
      getApprovalEmails: () => request('/org/approval-emails', approvalEmailStatusSchema),
      updateApprovalEmails: (input: UpdateApprovalEmailsInput) =>
        request('/org/approval-emails', approvalEmailStatusSchema, { method: 'PUT', body: input }),
      getZapierStatus: () => request('/org/zapier', zapierStatusSchema),
      /** Ends one connection Zapier made; what was already received is kept. */
      revokeZapierGrant: (id: string) =>
        requestEmpty(`/org/zapier/grants/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      /** Ends every connection; what was already received is kept. */
      disconnectZapier: () => requestEmpty('/org/zapier', { method: 'DELETE' }),
      /** What the consent page shows for the request in its address. */
      getOAuthConsent: (input: OAuthAuthorizeRequest) =>
        request('/org/oauth/authorize', oauthConsentSchema, { query: definedOnly(input) }),
      /** Allow or deny; the answer says where the browser goes next. */
      decideOAuth: (input: OAuthDecisionInput) =>
        request('/org/oauth/authorize', oauthDecisionResultSchema, {
          method: 'POST',
          body: input,
        }),
      listZapierEvents: (page: PageParams) =>
        request('/org/zapier/events', externalEventPageSchema, { query: page }),
      updateAutopilot: (input: UpdateAutopilotInput) =>
        request('/org/autopilot', autopilotStatusSchema, { method: 'PUT', body: input }),
      listLandingPages: () => request('/org/landing-pages', landingPageListSchema),
      listCampaignPlans: () =>
        request('/org/campaign-plans', z.object({ data: campaignPlanListSchema })),
      generateCampaignPlan: (input: GenerateCampaignPlanInput) =>
        request('/org/campaign-plans/generate', campaignPlanSchema, {
          method: 'POST',
          body: input,
        }),
      editCampaignPlan: (id: string, input: UpdateCampaignPlanInput) =>
        request(`/org/campaign-plans/${encodeURIComponent(id)}`, campaignPlanSchema, {
          method: 'PUT',
          body: input,
        }),
      proposeCampaignPlan: (id: string) =>
        request(`/org/campaign-plans/${encodeURIComponent(id)}/propose`, campaignPlanSchema, {
          method: 'POST',
        }),
      discardCampaignPlan: (id: string) =>
        request(
          `/org/campaign-plans/${encodeURIComponent(id)}/discard`,
          z.object({ id: z.string(), status: z.literal('discarded') }),
          { method: 'POST' },
        ),
      generateLandingPages: (input: GenerateLandingPagesInput) =>
        request('/org/landing-pages/generate', generateLandingPagesResponseSchema, {
          method: 'POST',
          body: input,
        }),
      previewLandingPage: (id: string) =>
        request(`/org/landing-pages/${encodeURIComponent(id)}/preview`, landingPagePreviewSchema, {
          method: 'POST',
        }),
      discardLandingPage: (id: string) =>
        request(`/org/landing-pages/${encodeURIComponent(id)}/discard`, discardedSchema, {
          method: 'POST',
        }),
      syncGoogleAds: () =>
        request('/org/connections/google_ads/sync', syncResponseSchema, { method: 'POST' }),
      disconnectGoogleAds: () => requestEmpty('/org/connections/google_ads', { method: 'DELETE' }),
    },
    /** A Meta data deletion request's status, by its confirmation code (public). */
    metaDataDeletionStatus: (code: string) =>
      request(`/meta/data-deletion/${encodeURIComponent(code)}`, metaDataDeletionStatusSchema, {
        public: true,
      }),
    admin: {
      listOrganizations: (page: PageParams) =>
        request('/admin/organizations', listResponseSchema(organizationSchema), { query: page }),
      createOrganization: (input: CreateOrganizationInput) =>
        request('/admin/organizations', organizationSchema, { method: 'POST', body: input }),
      deleteOrganization: (id: string) =>
        requestEmpty(`/admin/organizations/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      loadSampleCampaigns: (id: string) =>
        request(
          `/admin/organizations/${encodeURIComponent(id)}/sample-campaigns`,
          sampleCampaignsResponseSchema,
          { method: 'POST' },
        ),
      removeSampleCampaigns: (id: string) =>
        request(
          `/admin/organizations/${encodeURIComponent(id)}/sample-campaigns`,
          removeSampleCampaignsResponseSchema,
          { method: 'DELETE' },
        ),
      inviteUser: (input: AdminInviteUserInput) =>
        request('/admin/users/invite', profileSchema, { method: 'POST', body: input }),
      listUsers: (page: PageParams) =>
        request('/admin/users', listResponseSchema(profileSchema), { query: page }),
      updateUser: (id: string, input: UpdateUserInput) =>
        request(`/admin/users/${encodeURIComponent(id)}`, profileSchema, {
          method: 'PATCH',
          body: input,
        }),
      deleteUser: (id: string) =>
        requestEmpty(`/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      listAuditLog: (page: PageParams) =>
        request('/admin/audit-log', listResponseSchema(auditLogEntrySchema), { query: page }),
      listShopifyStores: (page: PageParams) =>
        request('/admin/shopify-stores', listResponseSchema(shopifyStoreLogEntrySchema), {
          query: page,
        }),
      getAiUsage: (days: number) => request('/admin/ai-usage', aiUsageSchema, { query: { days } }),
      getBilling: (days: number) =>
        request('/admin/billing', billingOverviewSchema, { query: { days } }),
      getEntitlements: (organizationId: string) =>
        request(
          `/admin/organizations/${encodeURIComponent(organizationId)}/entitlements`,
          adminEntitlementsSchema,
        ),
      setSubscription: (organizationId: string, input: UpdateSubscriptionInput) =>
        request(
          `/admin/organizations/${encodeURIComponent(organizationId)}/subscription`,
          adminEntitlementsSchema,
          { method: 'PUT', body: input },
        ),
      addEntitlementOverride: (organizationId: string, input: CreateEntitlementOverrideInput) =>
        request(
          `/admin/organizations/${encodeURIComponent(organizationId)}/entitlement-overrides`,
          entitlementOverrideSchema,
          { method: 'POST', body: input },
        ),
      getAiContextRecording: (organizationId: string) =>
        request(
          `/admin/organizations/${encodeURIComponent(organizationId)}/ai-context-recording`,
          aiContextRecordingSchema,
        ),
      setAiContextRecording: (organizationId: string, input: UpdateAiContextRecordingInput) =>
        request(
          `/admin/organizations/${encodeURIComponent(organizationId)}/ai-context-recording`,
          aiContextRecordingSchema,
          { method: 'PUT', body: input },
        ),
      removeEntitlementOverride: (organizationId: string, overrideId: string) =>
        requestEmpty(
          `/admin/organizations/${encodeURIComponent(organizationId)}/entitlement-overrides/${encodeURIComponent(overrideId)}`,
          { method: 'DELETE' },
        ),
    },
  };
}

export const api = createApiClient({ baseUrl: env.VITE_API_URL, getToken: supabaseToken });
