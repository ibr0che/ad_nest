-- Removes the AI chat's storage (2026-12-15, the owner's decision: AdNest has no customer-facing
-- AI chat; the AI works through purpose-built actions).
--
-- Apply only after the API without the chat is deployed: an older API reads and writes these.
-- Dropped: the chats, their folders, the per-organization memory state, the saved conversations,
-- and the chat_id links on AI runs, campaign plans and landing page drafts. Their indexes, column
-- grants and policies go with them. Kept: ai_runs and its other columns (the requests already
-- typed stay as history), campaign_plans and landing_page_drafts.

alter table public.ai_runs drop column chat_id;
alter table public.campaign_plans drop column chat_id;
alter table public.landing_page_drafts drop column chat_id;

drop table public.ai_chats;
drop table public.ai_chat_folders;
drop table public.ai_chat_state;
drop table public.ai_saved_chats;
