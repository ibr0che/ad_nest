import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignPlan, MeResponse } from '@adnest/shared';
import { CurrentUserContext } from '@/auth/AuthContext';
import { AiAssistant } from '@/components/AiAssistant';
import type * as ApiModule from '@/lib/api';
import { AI_CHAT } from './aiChatFixture';

const org = vi.hoisted(() => ({
  getSuggestionStatus: vi.fn(),
  listAiRequests: vi.fn(),
  listAiChats: vi.fn(),
  createAiChat: vi.fn(),
  listApprovals: vi.fn(),
  askAi: vi.fn(),
  generateCampaignPlan: vi.fn(),
  listCampaignPlans: vi.fn(),
  getEntitlements: vi.fn(),
}));
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, org: { ...actual.api.org, ...org } } };
});

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const ME: MeResponse = {
  user: {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    organization_id: ORG_ID,
    email: 'me@example.com',
    full_name: null,
    role: 'customer',
    org_role: 'owner',
    disabled_at: null,
    avatar_path: null,
    created_at: '2026-01-01T00:00:00.000Z',
  },
  organization: { id: ORG_ID, name: 'Org A', created_at: '2026-01-01T00:00:00.000Z' },
};

const PLAN: CampaignPlan = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  status: 'draft',
  brief: 'Create a campaign for my snowboards',
  product_id: null,
  model: 'test-model',
  created_by: null,
  created_at: '2026-12-01T12:00:00.000Z',
  edited_at: null,
  edited_by: null,
  approval_request_id: null,
  google_resource_name: null,
  plan: {
    campaign_type: 'search',
    name: 'Snowboards - US',
    goal: 'online_sales',
    currency: 'USD',
    daily_budget_micros: 30_000_000,
    budget_why: 'x',
    bidding: { strategy: 'maximize_clicks', target_cpa_micros: null, why: 'x' },
    locations: ['United States'],
    languages: ['English'],
    networks: { google_search: true, search_partners: false, display: false },
    final_url: 'https://boards.example.com',
    ad_groups: [
      {
        name: 'Beginner boards',
        theme: 'boards for beginners',
        keywords: [
          { text: 'beginner snowboard', match_type: 'phrase' },
          { text: 'snowboard for beginners', match_type: 'exact' },
        ],
        negative_keywords: [],
        ad: null,
      },
    ],
    negative_keywords: [],
    summary: 'One group.',
  },
  checks: {
    launch_requirements: [
      { what: 'Google Ads connected', done: true, why: 'x' },
      { what: 'A daily budget', done: false, why: 'Add your monthly ad budget.' },
    ],
    missing_information: [],
    assumptions: [],
    warnings: [],
    dropped: [],
    confidence: 'low',
    confidence_reasons: [],
    risk_level: 'medium',
    risk_reasons: [],
  },
};

function renderChat(path = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={client}>
        <CurrentUserContext.Provider value={ME}>
          <AiAssistant />
        </CurrentUserContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

function type(text: string) {
  fireEvent.change(screen.getByLabelText('Your request'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: /Send/ }));
}

beforeEach(() => {
  org.getSuggestionStatus
    .mockReset()
    .mockResolvedValue({ enabled: true, model: 'test-model', local: false });
  org.listAiRequests.mockReset().mockResolvedValue({ data: [] });
  org.listAiChats
    .mockReset()
    .mockResolvedValue({ folders: [], chats: [], remembers: false, separate_folders: false });
  org.createAiChat.mockReset().mockResolvedValue(AI_CHAT);
  org.listApprovals.mockReset().mockResolvedValue({ data: [], total: 0 });
  org.askAi.mockReset();
  org.generateCampaignPlan.mockReset().mockResolvedValue(PLAN);
  org.listCampaignPlans.mockReset().mockResolvedValue({ data: [PLAN] });
  // Unknown plan: the button shows and the API decides.
  org.getEntitlements.mockReset().mockReturnValue(new Promise(() => {}));
});

describe('the AI chat and new campaigns', () => {
  it('hands a request for a new campaign to the planner and shows the plan', async () => {
    renderChat();
    type('Create a campaign for my snowboards');

    await waitFor(() => expect(org.generateCampaignPlan).toHaveBeenCalledTimes(1));
    expect(org.generateCampaignPlan.mock.calls[0]![0]).toEqual({
      brief: 'Create a campaign for my snowboards',
      chat_id: AI_CHAT.id,
    });
    expect(org.askAi).not.toHaveBeenCalled();
    expect(await screen.findByText('Snowboards - US')).toBeInTheDocument();
    expect(screen.getByText('Ad groups: Beginner boards')).toBeInTheDocument();
    expect(screen.getByText(/A daily budget\. Add your monthly ad budget\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create in Google Ads (paused)' })).toHaveAttribute(
      'data-variant',
      'approve',
    );
    expect(screen.getByRole('link', { name: 'See or edit the whole plan' })).toHaveAttribute(
      'href',
      '/app/campaigns?view=waiting',
    );
  });

  it('sends a request for ad groups or ads for something new to the planner too', async () => {
    renderChat();
    type('Create ad groups for my snowboards and ski wax');
    await waitFor(() => expect(org.generateCampaignPlan).toHaveBeenCalledTimes(1));
    expect(org.askAi).not.toHaveBeenCalled();
    expect(await screen.findByText('Snowboards - US')).toBeInTheDocument();
  });

  it('builds the plan when the chat itself says the request is for a new campaign', async () => {
    // Words the patterns do not know; the API hands the request over.
    org.askAi.mockResolvedValue({
      answer: 'AdNest can build that as a new campaign.',
      skipped: [],
      created: [],
      rejected: [],
      handoff: 'campaign_plan',
    });
    renderChat();
    type('could we get something going on Google for our helmets');
    await waitFor(() => expect(org.askAi).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(org.generateCampaignPlan).toHaveBeenCalledTimes(1));
    // Built from the owner's own words, not the model's.
    expect(org.generateCampaignPlan.mock.calls[0]![0]).toEqual({
      brief: 'could we get something going on Google for our helmets',
      chat_id: AI_CHAT.id,
    });
    expect(await screen.findByText('Snowboards - US')).toBeInTheDocument();
  });

  it('shows the plan again when the chat it was written in is opened', async () => {
    org.listCampaignPlans.mockResolvedValue({ data: [{ ...PLAN, chat_id: AI_CHAT.id }] });
    renderChat(`/?chat=${AI_CHAT.id}`);
    expect(await screen.findByText('Snowboards - US')).toBeInTheDocument();
  });

  it('keeps other requests with the chat', async () => {
    org.askAi.mockResolvedValue({ answer: 'Fine.', skipped: [], created: [], rejected: [] });
    renderChat();
    type('Which campaigns need my attention?');
    await waitFor(() => expect(org.askAi).toHaveBeenCalledTimes(1));
    expect(org.generateCampaignPlan).not.toHaveBeenCalled();
  });

  it('keeps the reason in the conversation when the plan is refused', async () => {
    const { ApiError } = await import('@/lib/api');
    org.generateCampaignPlan.mockRejectedValue(
      new ApiError(403, 'not_entitled', 'Campaign planning is not in your plan.'),
    );
    renderChat();
    type('create a new campaign');
    expect(
      (await screen.findAllByText('Campaign planning is not in your plan.')).length,
    ).toBeGreaterThan(0);
  });
});
