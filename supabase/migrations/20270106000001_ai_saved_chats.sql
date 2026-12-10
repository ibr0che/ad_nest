-- AdNest AI's memory of earlier conversations (2026-12-10, the owner's request).
--
-- The chat page is rebuilt from ai_runs (the owner's typed request and the AI's answer, and
-- the reviews of every campaign). An owner can now press "Save context": the conversation
-- since the chat was last cleared is copied into ai_saved_chats and the chat is cleared.
-- The AI is given the newest saved chats with every later request, so it remembers what was
-- discussed and decided. Pressing "Clear chat" clears it without saving.
--
-- ai_saved_chats: one row per saved conversation, for the whole organization (every owner
-- shares one chat). `exchanges` is a JSON array, oldest first, of
-- { created_at, request (null for a review of every campaign), answer }, copied by the API
-- from ai_runs; at most 50. Kept until an owner deletes the saved chats ("Forget") or the
-- organization is deleted.
--
-- ai_chat_state: when the organization's chat was last cleared. The chat shows only what
-- came after it; ai_runs keeps every run as before (nothing is deleted from it).
--
-- Members read their own organization's rows, like ai_runs (which already holds the same
-- words); only the API writes.

create table public.ai_saved_chats (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- The owner who pressed "Save context".
  saved_by uuid,
  exchanges jsonb not null
    check (jsonb_typeof(exchanges) = 'array' and jsonb_array_length(exchanges) between 1 and 50),
  created_at timestamptz not null default now()
);

create index ai_saved_chats_organization_id_idx
  on public.ai_saved_chats (organization_id, created_at desc);

revoke all on public.ai_saved_chats from anon, authenticated;
grant select on public.ai_saved_chats to authenticated;
grant select, insert, delete on public.ai_saved_chats to service_role;

alter table public.ai_saved_chats enable row level security;

create policy "ai_saved_chats: members read their own, admins read all"
  on public.ai_saved_chats for select to authenticated
  using (
    organization_id = (select private.current_organization_id()) or (select private.is_admin())
  );

create table public.ai_chat_state (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  cleared_at timestamptz not null,
  -- The owner who last cleared (or saved) the chat.
  cleared_by uuid,
  updated_at timestamptz not null default now()
);

revoke all on public.ai_chat_state from anon, authenticated;
grant select on public.ai_chat_state to authenticated;
grant select, insert, update on public.ai_chat_state to service_role;

alter table public.ai_chat_state enable row level security;

create policy "ai_chat_state: members read their own, admins read all"
  on public.ai_chat_state for select to authenticated
  using (
    organization_id = (select private.current_organization_id()) or (select private.is_admin())
  );
