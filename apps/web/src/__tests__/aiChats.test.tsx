import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiExchange, MeResponse } from '@adnest/shared';
import { CurrentUserContext } from '@/auth/AuthContext';
import { AiAssistant } from '@/components/AiAssistant';
import { AiChatPanel } from '@/components/AiChatList';
import type * as ApiModule from '@/lib/api';
import { AI_CHAT } from './aiChatFixture';

const org = vi.hoisted(() => ({
  getSuggestionStatus: vi.fn(),
  listAiRequests: vi.fn(),
  listAiChats: vi.fn(),
  createAiChat: vi.fn(),
  updateAiChat: vi.fn(),
  createAiChatFolder: vi.fn(),
  renameAiChatFolder: vi.fn(),
  deleteAiChatFolder: vi.fn(),
  forgetAiChats: vi.fn(),
  saveAiChatSettings: vi.fn(),
  askAi: vi.fn(),
  listApprovals: vi.fn(),
  listLandingPages: vi.fn(),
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

const FOLDER = {
  id: 'ffffffff-0000-4000-8000-000000000001',
  name: 'Summer',
  created_at: '2026-12-01T00:00:00.000Z',
};
const IN_FOLDER = {
  ...AI_CHAT,
  id: 'cccccccc-0000-4000-8000-000000000002',
  folder_id: FOLDER.id,
  title: 'Plan the sale',
};
const ARCHIVED = {
  ...AI_CHAT,
  id: 'cccccccc-0000-4000-8000-000000000003',
  title: 'An old matter',
  archived_at: '2026-12-11T00:00:00.000Z',
};
const exchange = (request: string, answer: string): AiExchange => ({
  created_at: '2026-12-10T09:00:00.000Z',
  model: 'test-model',
  request,
  answer,
  skipped: [],
  proposals_created: 0,
});

function Address() {
  return <output aria-label="address">{useLocation().search}</output>;
}

function renderChat(path = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={client}>
        <CurrentUserContext.Provider value={ME}>
          <AiChatPanel />
          <AiAssistant />
          <Address />
        </CurrentUserContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

const address = () => screen.getByLabelText('address').textContent;
/** Opens a menu as the keyboard does; jsdom has no pointer events for Radix to open it with. */
async function openMenu(name: string) {
  fireEvent.keyDown(await screen.findByRole('button', { name }), { key: 'Enter' });
}

beforeEach(() => {
  window.localStorage.clear();
  for (const fn of Object.values(org)) fn.mockReset();
  org.getSuggestionStatus.mockResolvedValue({ enabled: true, model: 'test-model', local: false });
  org.listAiChats.mockResolvedValue({
    folders: [FOLDER],
    chats: [AI_CHAT, IN_FOLDER, ARCHIVED],
    remembers: true,
    separate_folders: false,
  });
  org.listAiRequests.mockImplementation(async (id: string) => ({
    data: [
      id === AI_CHAT.id
        ? exchange('How is Brand search doing?', 'It is doing well.')
        : exchange('Plan the sale', 'Start with the budget.'),
    ],
  }));
  org.createAiChat.mockResolvedValue(AI_CHAT);
  org.listApprovals.mockResolvedValue({ data: [], total: 0 });
  org.listLandingPages.mockResolvedValue({ data: [], sandbox_preview: false });
  org.listCampaignPlans.mockResolvedValue({ data: [] });
  org.getEntitlements.mockReturnValue(new Promise(() => {}));
});

describe('the chats on the AdNest AI page', () => {
  it('lists chats by folder, with archived ones apart', async () => {
    renderChat();
    const folder = await screen.findByRole('region', { name: 'Summer' });
    expect(within(folder).getByRole('link', { name: 'Plan the sale' })).toBeInTheDocument();
    const loose = screen.getByRole('region', { name: 'Chats in no folder' });
    expect(within(loose).getAllByRole('link')).toHaveLength(1);
    expect(screen.getByText('Archived (1)')).toBeInTheDocument();
    expect(within(loose).queryByText('An old matter')).not.toBeInTheDocument();
  });

  it('folds up a folder, and collapses the whole list, which stays collapsed', async () => {
    renderChat();
    fireEvent.click(await screen.findByRole('button', { name: 'Summer' }));
    expect(screen.queryByRole('link', { name: 'Plan the sale' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Summer' }));
    expect(screen.getByRole('link', { name: 'Plan the sale' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Hide chats and folders' }));
    expect(screen.queryByRole('navigation', { name: 'Chats' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'New chat' })).toBeInTheDocument();
    cleanup();

    renderChat();
    fireEvent.click(await screen.findByRole('button', { name: 'Show chats and folders' }));
    expect(await screen.findByRole('link', { name: 'Plan the sale' })).toBeInTheDocument();
  });

  it('opens one chat at a time, showing nothing of the other', async () => {
    renderChat(`/?chat=${AI_CHAT.id}`);
    expect(await screen.findByText('It is doing well.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('link', { name: 'Plan the sale' }));

    expect(await screen.findByText('Start with the budget.')).toBeInTheDocument();
    expect(screen.queryByText('It is doing well.')).not.toBeInTheDocument();
  });

  it('starts a chat in a folder with its first request, which names it', async () => {
    const started = { ...IN_FOLDER, id: 'cccccccc-0000-4000-8000-000000000009' };
    org.createAiChat.mockResolvedValue(started);
    org.listAiRequests.mockResolvedValue({ data: [] });
    org.askAi.mockResolvedValue({ answer: 'Done.', created: [], skipped: [], rejected: [] });
    renderChat();
    fireEvent.click(await screen.findByRole('button', { name: 'New chat in Summer' }));
    expect(await screen.findByText('New chat in “Summer”')).toBeInTheDocument();
    expect(org.createAiChat).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Your request'), { target: { value: 'Lower budgets' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByText('Done.')).toBeInTheDocument();
    expect(org.createAiChat).toHaveBeenCalledWith({
      message: 'Lower budgets',
      folder_id: FOLDER.id,
    });
    expect(org.askAi).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Lower budgets', chat_id: started.id }),
    );
    await waitFor(() => expect(address()).toBe(`?chat=${started.id}`));

    // A second request goes on in the same chat.
    fireEvent.change(screen.getByLabelText('Your request'), { target: { value: 'And bids?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(org.askAi).toHaveBeenCalledTimes(2));
    expect(org.createAiChat).toHaveBeenCalledTimes(1);
  });

  it('puts the words back when the chat could not be started', async () => {
    org.createAiChat.mockRejectedValue(new Error('down'));
    renderChat();
    fireEvent.change(await screen.findByLabelText('Your request'), {
      target: { value: 'Lower budgets' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(org.createAiChat).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByLabelText('Your request')).toHaveValue('Lower budgets'));
    expect(org.askAi).not.toHaveBeenCalled();
  });

  it('archives the open chat and leaves it', async () => {
    org.updateAiChat.mockResolvedValue({ ...AI_CHAT, archived_at: '2026-12-13T00:00:00.000Z' });
    renderChat(`/?chat=${AI_CHAT.id}`);
    await openMenu(`Options for ${AI_CHAT.title}`);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    await waitFor(() =>
      expect(org.updateAiChat).toHaveBeenCalledWith(AI_CHAT.id, { archived: true }),
    );
    await waitFor(() => expect(address()).toBe(''));
  });

  it('creates and renames a folder', async () => {
    org.createAiChatFolder.mockResolvedValue(FOLDER);
    org.renameAiChatFolder.mockResolvedValue(FOLDER);
    renderChat();
    fireEvent.click(await screen.findByRole('button', { name: 'New folder' }));
    fireEvent.change(screen.getByLabelText('Folder name'), { target: { value: ' Autumn ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create folder' }));
    await waitFor(() => expect(org.createAiChatFolder).toHaveBeenCalledWith('Autumn'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await openMenu('Options for folder Summer');
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const name = await screen.findByLabelText('Folder name');
    expect(name).toHaveValue('Summer');
    fireEvent.change(name, { target: { value: 'Winter' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(org.renameAiChatFolder).toHaveBeenCalledWith(FOLDER.id, 'Winter'));
  });

  it('asks before deleting a folder, and says its chats are kept', async () => {
    org.deleteAiChatFolder.mockResolvedValue(undefined);
    renderChat();
    await openMenu('Options for folder Summer');
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    expect(await screen.findByText(/Its chats are kept/)).toBeInTheDocument();
    expect(org.deleteAiChatFolder).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete folder' }));
    await waitFor(() => expect(org.deleteAiChatFolder).toHaveBeenCalledWith(FOLDER.id));
  });

  it('gives each folder its own memory when the owner ticks it', async () => {
    org.saveAiChatSettings.mockResolvedValue({ separate_folders: true });
    renderChat();
    const box = await screen.findByRole('checkbox', { name: /Separate memory for each folder/ });
    expect(box).not.toBeChecked();
    org.listAiChats.mockResolvedValue({
      folders: [FOLDER],
      chats: [AI_CHAT],
      remembers: true,
      separate_folders: true,
    });
    fireEvent.click(box);
    await waitFor(() =>
      expect(org.saveAiChatSettings).toHaveBeenCalledWith({ separate_folders: true }),
    );
    await waitFor(() => expect(box).toBeChecked());
    expect(screen.getByText(/each folder apart/)).toBeInTheDocument();
  });

  it('makes the AI forget only after asking', async () => {
    org.forgetAiChats.mockResolvedValue({ forgotten_at: '2026-12-13T00:00:00.000Z' });
    renderChat();
    fireEvent.click(await screen.findByRole('button', { name: 'Forget it all' }));
    expect(await screen.findByText('Forget what was said so far?')).toBeInTheDocument();
    expect(org.forgetAiChats).not.toHaveBeenCalled();
    org.listAiChats.mockResolvedValue({
      folders: [],
      chats: [AI_CHAT],
      remembers: false,
      separate_folders: false,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Forget' }));
    await waitFor(() => expect(org.forgetAiChats).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.queryByText(/remembers what you say/)).not.toBeInTheDocument(),
    );
  });
});
