import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LandingPageDraft, MeResponse, Product } from '@adnest/shared';
import { CurrentUserContext } from '@/auth/AuthContext';
import { AiAssistant } from '@/components/AiAssistant';
import type * as ApiModule from '@/lib/api';
import { AI_CHAT } from './aiChatFixture';

const mocks = vi.hoisted(() => ({
  org: {
    getSuggestionStatus: vi.fn(),
    listAiRequests: vi.fn(),
    listAiChats: vi.fn(),
    createAiChat: vi.fn(),
    listApprovals: vi.fn(),
    askAi: vi.fn(),
    generateCampaignPlan: vi.fn(),
    listCampaignPlans: vi.fn(),
    getEntitlements: vi.fn(),
    listProducts: vi.fn(),
    listLandingPages: vi.fn(),
    generateLandingPages: vi.fn(),
    previewLandingPage: vi.fn(),
    discardLandingPage: vi.fn(),
  },
}));
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    api: { ...actual.api, org: { ...actual.api.org, ...mocks.org } },
  };
});
const org = mocks.org;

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

function product(id: string, title: string): Product {
  return {
    id,
    organization_id: ORG_ID,
    source: 'shopify',
    external_id: id,
    title,
    status: 'active',
    currency: 'USD',
    price_micros: 100_000_000,
    total_inventory: 5,
    source_updated_at: null,
    synced_at: '2026-12-01T00:00:00.000Z',
    created_at: '2026-12-01T00:00:00.000Z',
  };
}
const BOARD = product('cccccccc-0000-4000-8000-000000000001', 'The Complete Snowboard');
const WAX = product('cccccccc-0000-4000-8000-000000000002', 'Ski Wax Deluxe');

function draft(id: string, over: Partial<LandingPageDraft> = {}): LandingPageDraft {
  return {
    id,
    product_id: BOARD.id,
    product_title: BOARD.title,
    concept: 'benefit_first',
    concept_name: 'Benefit first',
    content: {
      headline: 'Ride with ease',
      subheadline: 'A board for every day',
      bullets: ['Light', 'Steady'],
      sections: [],
      cta: 'Shop now',
    },
    target_url: 'https://shop.example.com/products/the-complete-snowboard',
    target_url_built: false,
    html: '<!doctype html><title>x</title><h1>Ride with ease</h1>',
    status: 'draft',
    model: 'page-model',
    created_by: ME.user.id,
    created_at: '2026-12-09T10:00:00.000Z',
    ...over,
  };
}
const DRAFT_A = draft('dddddddd-0000-4000-8000-000000000001');
const DRAFT_B = draft('dddddddd-0000-4000-8000-000000000002', {
  concept_name: 'Problem and answer',
  content: { ...DRAFT_A.content, headline: 'No more wobbles' },
});

function entitlements(capabilities: string[]) {
  return {
    plan: 'pro',
    status: 'active',
    capabilities,
    limits: { maxLandingPageBuilds: 100 },
    usage: { maxLandingPageBuilds: 0 },
  };
}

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

async function type(text: string) {
  // Wait for the products, as an owner would see the page before typing.
  await waitFor(() => expect(org.listProducts).toHaveBeenCalled());
  await waitFor(() => expect(org.getEntitlements).toHaveBeenCalled());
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
  org.generateCampaignPlan.mockReset();
  org.listCampaignPlans.mockReset().mockResolvedValue({ data: [] });
  org.getEntitlements.mockReset().mockResolvedValue(entitlements(['LANDING_PAGE_BUILDER']));
  org.listProducts.mockReset().mockResolvedValue({ data: [BOARD, WAX], total: 2 });
  org.listLandingPages.mockReset().mockResolvedValue({ data: [], sandbox_preview: true });
  org.generateLandingPages
    .mockReset()
    .mockResolvedValue({ drafts: [DRAFT_A, DRAFT_B], refused: [] });
  org.previewLandingPage.mockReset();
  org.discardLandingPage.mockReset();
});

describe('landing pages in the AI chat', () => {
  it('writes pages for the product the words name, without asking the chat model', async () => {
    renderChat();
    await type('Make a landing page for The Complete Snowboard, for beginners');

    await waitFor(() => expect(org.generateLandingPages).toHaveBeenCalledTimes(1));
    expect(org.generateLandingPages.mock.calls[0]![0]).toEqual({
      product_id: BOARD.id,
      note: 'Make a landing page for The Complete Snowboard, for beginners',
      chat_id: AI_CHAT.id,
    });
    expect(org.askAi).not.toHaveBeenCalled();
    expect(org.generateCampaignPlan).not.toHaveBeenCalled();
    expect(await screen.findByText(/I wrote 2 page ideas for/)).toBeInTheDocument();
    expect(screen.getByTitle('Preview: Ride with ease')).toHaveAttribute('sandbox', '');
    expect(screen.getByTitle('Preview: No more wobbles')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Preview in a sandbox' })).toHaveLength(2);
  });

  it('asks which product when the words name none, then writes for the one chosen', async () => {
    renderChat();
    await type('Write me a landing page for my best seller');

    const form = (await screen.findByText('Which product is the landing page for?')).closest(
      'form',
    )!;
    expect(org.generateLandingPages).not.toHaveBeenCalled();
    fireEvent.change(within(form).getByRole('combobox'), { target: { value: WAX.id } });
    fireEvent.click(within(form).getByRole('button', { name: 'Write page ideas' }));

    await waitFor(() => expect(org.generateLandingPages).toHaveBeenCalledTimes(1));
    expect(org.generateLandingPages.mock.calls[0]![0]).toEqual({
      product_id: WAX.id,
      note: 'Write me a landing page for my best seller',
      chat_id: AI_CHAT.id,
    });
    expect(await screen.findByText(/I wrote 2 page ideas for/)).toBeInTheDocument();
  });

  it('serves a page from a sandbox and links to it and to the comparison', async () => {
    org.previewLandingPage.mockResolvedValue({
      id: DRAFT_A.id,
      preview_url: 'https://8080-token.preview.example/p/a/',
      compare_url: 'https://8080-token.preview.example/',
      variants: 2,
      expires_at: new Date(Date.now() + 600_000).toISOString(),
    });
    renderChat();
    await type('landing page for the complete snowboard');
    const buttons = await screen.findAllByRole('button', { name: 'Preview in a sandbox' });
    fireEvent.click(buttons[0]!);

    await waitFor(() => expect(org.previewLandingPage).toHaveBeenCalledWith(DRAFT_A.id));
    expect(await screen.findByRole('link', { name: /Open this page/ })).toHaveAttribute(
      'href',
      'https://8080-token.preview.example/p/a/',
    );
    expect(screen.getByRole('link', { name: /Compare all 2 ideas side by side/ })).toHaveAttribute(
      'href',
      'https://8080-token.preview.example/',
    );
  });

  it('shows pages written before, once, without a request bubble', async () => {
    const inChat = [DRAFT_B, DRAFT_A].map((page) => ({ ...page, chat_id: AI_CHAT.id }));
    // Written in another chat: not shown in this one.
    const elsewhere = draft('dddddddd-0000-4000-8000-000000000003');
    org.listLandingPages.mockResolvedValue({
      data: [elsewhere, ...inChat],
      sandbox_preview: false,
    });
    renderChat(`/?chat=${AI_CHAT.id}`);
    expect(await screen.findByText(/Landing page ideas: 2 page ideas for/)).toBeInTheDocument();
    expect(screen.getAllByTitle(/^Preview: /)).toHaveLength(2);
    // No sandbox on this server: no preview button.
    expect(screen.queryByRole('button', { name: 'Preview in a sandbox' })).not.toBeInTheDocument();
  });

  it('says the feature is not available instead of writing, naming no plan', async () => {
    org.getEntitlements.mockResolvedValue(entitlements([]));
    renderChat();
    await type('Make a landing page for The Complete Snowboard');
    expect(await screen.findByText('Not available for your organization.')).toBeInTheDocument();
    expect(screen.queryByText(/upgrade/i)).toBeNull();
    expect(org.generateLandingPages).not.toHaveBeenCalled();
  });

  it('keeps the reason in the conversation when writing fails', async () => {
    const { ApiError } = await import('@/lib/api');
    org.generateLandingPages.mockRejectedValue(
      new ApiError(403, 'limit_reached', 'You have used every landing page build this month.'),
    );
    renderChat();
    await type('Make a landing page for The Complete Snowboard');
    expect(
      (await screen.findAllByText('You have used every landing page build this month.')).length,
    ).toBeGreaterThan(0);
  });

  it('leaves questions about landing pages to the chat', async () => {
    org.askAi.mockResolvedValue({
      answer: 'A clear headline.',
      skipped: [],
      created: [],
      rejected: [],
    });
    renderChat();
    await type('What makes a good landing page?');
    await waitFor(() => expect(org.askAi).toHaveBeenCalledTimes(1));
    expect(org.generateLandingPages).not.toHaveBeenCalled();
  });
});
