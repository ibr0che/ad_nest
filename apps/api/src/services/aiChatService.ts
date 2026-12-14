import type {
  AiChat,
  AiChatFolder,
  AiChatList,
  AiChatSettings,
  AiChatsForgotten,
  AiConversation,
  AuditAction,
  CreateAiChatInput,
  UpdateAiChatInput,
} from '@adnest/shared';
import { MAX_CHAT_EXCHANGES, MAX_CHAT_TITLE_LENGTH } from '@adnest/shared';
import { notFound } from '../lib/errors';
import { requireOrgOwner } from '../lib/orgScope';
import type { AiChatRepository, Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

/** The kinds of AI run a chat is made of: a review of every campaign, and a typed request. */
export const REVIEW_PURPOSE = 'suggest_changes';
export const OWNER_REQUEST_PURPOSE = 'owner_request';
const CHAT_PURPOSES = [OWNER_REQUEST_PURPOSE, REVIEW_PURPOSE];
// shortcut: lists the 200 most recently used chats, add paging when an organization has more.
const MAX_CHATS_LISTED = 200;

/** The first line of the first request, cut to fit (by character, so an emoji stays whole). */
export function chatTitle(message: string): string {
  const line = [...message.trim().split(/\r?\n/)[0]!.trim()];
  return line.length > MAX_CHAT_TITLE_LENGTH
    ? `${line.slice(0, MAX_CHAT_TITLE_LENGTH - 1).join('')}…`
    : line.join('');
}

/**
 * Marks a chat as just used, before something is written in it: it moves to the top of the
 * list, and back out of the archive. Returns it. Another organization's chat is not found.
 */
export async function touchChat(
  aiChat: AiChatRepository,
  organizationId: string,
  chatId: string,
): Promise<AiChat> {
  const chat = await aiChat.updateChat(organizationId, chatId, {
    last_message_at: new Date().toISOString(),
    archived_at: null,
  });
  if (!chat) throw notFound('Chat not found');
  return chat;
}

/**
 * The AdNest AI page's chats and folders, shared by an organization's owners. Owners only
 * throughout. The AI's memory covers every chat and folder, unless an owner keeps folders apart.
 */
export function createAiChatService(
  repos: Pick<Repositories, 'aiChat' | 'aiRuns' | 'auditLog'>,
  now: () => Date = () => new Date(),
) {
  function audit(
    organizationId: string,
    actor: AuthUser,
    action: AuditAction,
    target: { type: 'ai_chat' | 'ai_chat_folder' | 'organization'; id: string },
    metadata: Record<string, unknown> = {},
  ) {
    return repos.auditLog.insert({
      organization_id: organizationId,
      actor_id: actor.id,
      action,
      target_type: target.type,
      target_id: target.id,
      metadata,
    });
  }

  /** Throws unless the folder is the organization's own. */
  async function requireFolder(organizationId: string, folderId: string): Promise<AiChatFolder> {
    const folder = await repos.aiChat.findFolder(organizationId, folderId);
    if (!folder) throw notFound('Folder not found');
    return folder;
  }

  return {
    async list(actor: AuthUser): Promise<AiChatList> {
      const organizationId = requireOrgOwner(actor);
      const [folders, chats, saved, cleared, separateFolders] = await Promise.all([
        repos.aiChat.listFolders(organizationId),
        repos.aiChat.listChats(organizationId, MAX_CHATS_LISTED),
        repos.aiChat.listSaved(organizationId, 1),
        repos.aiChat.clearedAt(organizationId),
        repos.aiChat.separateFolders(organizationId),
      ]);
      const said = await repos.aiRuns.listChat(organizationId, CHAT_PURPOSES, cleared, 1);
      return {
        folders,
        chats,
        remembers: saved.length > 0 || said.length > 0,
        separate_folders: separateFolders,
      };
    },

    /** Starts a chat, named after its first request. Nothing is sent to the AI here. */
    async create(actor: AuthUser, input: CreateAiChatInput): Promise<AiChat> {
      const organizationId = requireOrgOwner(actor);
      const folderId = input.folder_id ?? null;
      if (folderId) await requireFolder(organizationId, folderId);
      const chat = await repos.aiChat.createChat({
        organization_id: organizationId,
        folder_id: folderId,
        title: chatTitle(input.message),
        created_by: actor.id,
      });
      await audit(organizationId, actor, 'ai.chat_created', { type: 'ai_chat', id: chat.id });
      return chat;
    },

    /** What was said in one chat, newest first: requests, answers and reviews. */
    async conversation(actor: AuthUser, id: string): Promise<AiConversation> {
      const organizationId = requireOrgOwner(actor);
      if (!(await repos.aiChat.findChat(organizationId, id))) throw notFound('Chat not found');
      const data = await repos.aiRuns.listExchanges(
        organizationId,
        id,
        CHAT_PURPOSES,
        MAX_CHAT_EXCHANGES,
      );
      return { data };
    },

    /** Moves a chat to a folder (or out of one), archives it or brings it back. */
    async update(actor: AuthUser, id: string, input: UpdateAiChatInput): Promise<AiChat> {
      const organizationId = requireOrgOwner(actor);
      const folder = input.folder_id ? await requireFolder(organizationId, input.folder_id) : null;
      const chat = await repos.aiChat.updateChat(organizationId, id, {
        ...(input.folder_id === undefined ? {} : { folder_id: input.folder_id }),
        ...(input.archived === undefined
          ? {}
          : { archived_at: input.archived ? now().toISOString() : null }),
      });
      if (!chat) throw notFound('Chat not found');
      const target = { type: 'ai_chat', id } as const;
      if (input.folder_id !== undefined) {
        await audit(organizationId, actor, 'ai.chat_moved', target, {
          folder: folder?.name ?? null,
        });
      }
      if (input.archived !== undefined) {
        const action = input.archived ? 'ai.chat_archived' : 'ai.chat_restored';
        await audit(organizationId, actor, action, target);
      }
      return chat;
    },

    async createFolder(actor: AuthUser, name: string): Promise<AiChatFolder> {
      const organizationId = requireOrgOwner(actor);
      const folder = await repos.aiChat.createFolder({
        organization_id: organizationId,
        name,
        created_by: actor.id,
      });
      const target = { type: 'ai_chat_folder', id: folder.id } as const;
      await audit(organizationId, actor, 'ai.folder_created', target, { name });
      return folder;
    },

    async renameFolder(actor: AuthUser, id: string, name: string): Promise<AiChatFolder> {
      const organizationId = requireOrgOwner(actor);
      const { name: from } = await requireFolder(organizationId, id);
      const folder = await repos.aiChat.renameFolder(organizationId, id, name);
      if (!folder) throw notFound('Folder not found');
      const target = { type: 'ai_chat_folder', id } as const;
      await audit(organizationId, actor, 'ai.folder_renamed', target, { from, name });
      return folder;
    },

    /** Deletes a folder. Its chats are kept, in no folder (the database's `on delete set null`). */
    async deleteFolder(actor: AuthUser, id: string): Promise<void> {
      const organizationId = requireOrgOwner(actor);
      const { name } = await requireFolder(organizationId, id);
      await repos.aiChat.deleteFolder(organizationId, id);
      const target = { type: 'ai_chat_folder', id } as const;
      await audit(organizationId, actor, 'ai.folder_deleted', target, { name });
    },

    /** Whether each folder has a memory of its own, or all chats and folders share one. */
    async saveSettings(actor: AuthUser, input: AiChatSettings): Promise<AiChatSettings> {
      const organizationId = requireOrgOwner(actor);
      await repos.aiChat.setSeparateFolders(organizationId, input.separate_folders);
      await audit(
        organizationId,
        actor,
        input.separate_folders ? 'ai.folder_memory_separated' : 'ai.folder_memory_shared',
        { type: 'organization', id: organizationId },
      );
      return input;
    },

    /**
     * "Forget": the AI no longer remembers anything said so far, in any chat. The chats stay on
     * the page to read.
     */
    async forget(actor: AuthUser): Promise<AiChatsForgotten> {
      const organizationId = requireOrgOwner(actor);
      const cleared = await repos.aiChat.clearedAt(organizationId);
      const [newest] = await repos.aiRuns.listChat(organizationId, CHAT_PURPOSES, cleared, 1);
      // The newest run's own time when the database's clock is ahead of this server's, so that
      // run is forgotten too.
      const at = now();
      const forgottenAt =
        newest && Date.parse(newest.created_at) > at.getTime()
          ? newest.created_at
          : at.toISOString();
      await repos.aiChat.setClearedAt(organizationId, forgottenAt, actor.id);
      const deleted = await repos.aiChat.deleteSaved(organizationId);
      const target = { type: 'organization', id: organizationId } as const;
      await audit(organizationId, actor, 'ai.saved_chats_deleted', target, { deleted });
      return { forgotten_at: forgottenAt };
    },
  };
}

export type AiChatService = ReturnType<typeof createAiChatService>;
