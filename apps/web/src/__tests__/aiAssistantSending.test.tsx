import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '@adnest/shared';
import { CurrentUserContext } from '@/auth/AuthContext';
import { AiAssistant } from '@/components/AiAssistant';
import { ApiError } from '@/lib/api';
import type * as ApiModule from '@/lib/api';
import { AI_CHAT } from './aiChatFixture';

const org = vi.hoisted(() => ({
  getSuggestionStatus: vi.fn(),
  listAiRequests: vi.fn(),
  listAiChats: vi.fn(),
  createAiChat: vi.fn(),
  listApprovals: vi.fn(),
  listLandingPages: vi.fn(),
  askAi: vi.fn(),
  suggestApprovals: vi.fn(),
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

const box = () => screen.getByLabelText('Your request') as HTMLTextAreaElement;
function send(text: string) {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: /Send/ }));
}

/** A promise the test settles itself, to hold an answer back. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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
  org.listLandingPages.mockReset().mockResolvedValue({ data: [], sandbox_preview: false });
  org.askAi.mockReset();
  org.suggestApprovals.mockReset();
  org.getEntitlements.mockReset().mockReturnValue(new Promise(() => {}));
});

describe('sending to the AI chat', () => {
  it('shows what was sent at once and empties the box while the answer is on its way', async () => {
    const answer = deferred<unknown>();
    org.askAi.mockReturnValue(answer.promise);
    renderChat();
    await screen.findByText('What can I help with?');

    send('How is Brand search doing?');

    expect(screen.getByText('How is Brand search doing?')).toBeInTheDocument();
    expect(box().value).toBe('');
    expect(screen.getByText(/Thinking…/)).toBeInTheDocument();
    // The box stays open for the next thought; sending waits for this answer.
    expect(box()).not.toBeDisabled();
    expect(screen.getByRole('button', { name: /Send/ })).toBeDisabled();

    answer.resolve({ answer: 'It is doing well.', created: [], skipped: [], rejected: [] });
    expect(await screen.findByText('It is doing well.')).toBeInTheDocument();
    expect(screen.getAllByText('How is Brand search doing?')).toHaveLength(1);
    expect(screen.queryByText(/Thinking…/)).not.toBeInTheDocument();
  });

  it('shows the answer without waiting for the other lists to be fetched again', async () => {
    org.askAi.mockResolvedValue({
      answer: 'Here is my answer.',
      created: [],
      skipped: [],
      rejected: [],
    });
    renderChat();
    await screen.findByText('What can I help with?');
    // From now on the lists refreshed after an answer never arrive.
    org.listApprovals.mockReturnValue(new Promise(() => {}));
    org.listAiRequests.mockReturnValue(new Promise(() => {}));

    send('Anything to change?');

    expect(await screen.findByText('Here is my answer.')).toBeInTheDocument();
    expect(screen.queryByText(/Thinking…/)).not.toBeInTheDocument();
  });

  it('keeps a failed request in the chat and puts its words back in the box', async () => {
    org.askAi.mockRejectedValue(new ApiError(503, 'unavailable', 'The AI could not be reached.'));
    renderChat();
    await screen.findByText('What can I help with?');

    send('Pause Summer sale');

    expect(await screen.findByText('The AI could not answer this.')).toBeInTheDocument();
    expect(screen.getByText('Pause Summer sale', { selector: 'p' })).toBeInTheDocument();
    expect(box().value).toBe('Pause Summer sale');
  });

  it('shows a review of every campaign as asked at once', async () => {
    org.suggestApprovals.mockReturnValue(new Promise(() => {}));
    renderChat();
    await screen.findByText('What can I help with?');

    fireEvent.click(screen.getByRole('button', { name: 'Review all campaigns' }));

    expect(await screen.findByText('Review all my campaigns')).toBeInTheDocument();
    expect(screen.getByText(/Reviewing your campaigns… 0s. This/)).toBeInTheDocument();
  });
});
