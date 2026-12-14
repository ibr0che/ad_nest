-- A memory of its own for each AI chat folder (2026-12-13, the owner's request).
--
-- Off (the default): the AI remembers what was said in every chat and folder, as before.
-- On: in a folder's chat it remembers only that folder's chats, and in a chat in no folder only
-- what was said in no folder. One setting per organization, shared by its owners; only the API
-- writes it.
alter table public.ai_chat_state
  add column separate_folders boolean not null default false,
  -- The setting can be changed before anyone has told the AI to forget.
  alter column cleared_at drop not null;
