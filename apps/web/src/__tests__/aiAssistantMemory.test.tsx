import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiExchange, MeResponse } from '@adnest/shared';
import { CurrentUserContext } from '@/auth/AuthContext';
import { AiAssistant } from '@/components/AiAssistant';
import type * as ApiModule from '@/lib/api';

const org = vi.hoisted(() => ({
  getSuggestionStatus: vi.fn(),
  listAiRequests: vi.fn(),
  listApprovals: vi.fn(),
  listLandingPages: vi.fn(),
  saveAiChat: vi.fn(),
  clearAiChat: vi.fn(),
  forgetAiChats: vi.fn(),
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

const EXCHANGE: AiExchange = {
  created_at: '2026-12-10T09:00:00.000Z',
  model: 'test-model',
  request: 'How is Brand search doing?',
  answer: 'Brand search is doing well.',
  skipped: [],
  proposals_created: 0,
};
const EMPTY = { data: [], cleared_at: '2026-12-10T10:00:00.000Z', saved_chats: 1 };

function renderChat() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <CurrentUserContext.Provider value={ME}>
          <AiAssistant />
        </CurrentUserContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  org.getSuggestionStatus
    .mockReset()
    .mockResolvedValue({ enabled: true, model: 'test-model', local: false, last_review: null });
  org.listAiRequests
    .mockReset()
    .mockResolvedValue({ data: [EXCHANGE], cleared_at: null, saved_chats: 0 });
  org.listApprovals.mockReset().mockResolvedValue({ data: [], total: 0 });
  org.listLandingPages.mockReset().mockResolvedValue({ data: [], sandbox_preview: false });
  org.saveAiChat.mockReset();
  org.clearAiChat.mockReset();
  org.forgetAiChats.mockReset();
  org.getEntitlements.mockReset().mockReturnValue(new Promise(() => {}));
});

describe('saving and clearing the AI chat', () => {
  it('saves the chat for the AI to remember and clears it', async () => {
    org.saveAiChat.mockImplementation(async () => {
      org.listAiRequests.mockResolvedValue(EMPTY);
      return { saved_exchanges: 1, cleared_at: EMPTY.cleared_at, saved_chats: 1 };
    });
    renderChat();
    expect(await screen.findByText('Brand search is doing well.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save context' }));

    await waitFor(() => expect(org.saveAiChat).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.queryByText('Brand search is doing well.')).not.toBeInTheDocument(),
    );
    expect(await screen.findByText(/AdNest AI remembers 1 saved chat/)).toBeInTheDocument();
    expect(screen.getByText('What can I help with?')).toBeInTheDocument();
  });

  it('offers neither while the chat is empty', async () => {
    org.listAiRequests.mockResolvedValue({ data: [], cleared_at: null, saved_chats: 0 });
    renderChat();
    expect(await screen.findByText('What can I help with?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save context' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Clear chat' })).toBeDisabled();
    expect(screen.queryByText(/AdNest AI remembers/)).not.toBeInTheDocument();
  });

  it('asks before clearing, and clears without saving', async () => {
    org.clearAiChat.mockImplementation(async () => {
      org.listAiRequests.mockResolvedValue({ ...EMPTY, saved_chats: 0 });
      return { cleared_at: EMPTY.cleared_at };
    });
    renderChat();
    expect(await screen.findByText('Brand search is doing well.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear chat' }));
    expect(await screen.findByText('Clear the chat?')).toBeInTheDocument();
    expect(org.clearAiChat).not.toHaveBeenCalled();
    const confirm = screen
      .getAllByRole('button', { name: 'Clear chat' })
      .find((button) => button.closest('[role="alertdialog"]'))!;
    fireEvent.click(confirm);

    await waitFor(() => expect(org.clearAiChat).toHaveBeenCalledTimes(1));
    expect(org.saveAiChat).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByText('Brand search is doing well.')).not.toBeInTheDocument(),
    );
  });

  it('hides a review from before the chat was cleared', async () => {
    org.getSuggestionStatus.mockResolvedValue({
      enabled: true,
      model: 'test-model',
      local: false,
      last_review: {
        created_at: '2026-12-10T08:00:00.000Z',
        model: 'test-model',
        summary: 'An old review.',
        skipped: [],
        proposals_created: 0,
      },
    });
    org.listAiRequests.mockResolvedValue({ ...EMPTY, saved_chats: 0 });
    renderChat();
    expect(await screen.findByText('What can I help with?')).toBeInTheDocument();
    expect(screen.queryByText('An old review.')).not.toBeInTheDocument();
  });

  it('says how many saved chats the AI remembers, and forgets them after asking', async () => {
    org.listAiRequests.mockResolvedValue({ ...EMPTY, saved_chats: 7 });
    org.forgetAiChats.mockImplementation(async () => {
      org.listAiRequests.mockResolvedValue({ ...EMPTY, saved_chats: 0 });
      return { deleted: 7 };
    });
    renderChat();
    expect(
      await screen.findByText(/AdNest AI remembers your newest 5 of 7 saved chats/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Forget them' }));
    expect(await screen.findByText('Forget the saved chats?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Forget saved chats' }));

    await waitFor(() => expect(org.forgetAiChats).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText(/AdNest AI remembers/)).not.toBeInTheDocument());
  });
});
