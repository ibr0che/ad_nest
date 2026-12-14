-- Folders and several chats on the AdNest AI page (2026-12-13, the owner's request).
--
-- ai_chat_folders: an organization's folders, shared by its owners like everything in the chat.
-- ai_chats: one row per chat, titled with the first line of its first request. A chat is in one
-- folder or in none; deleting a folder keeps its chats. An archived chat is only hidden from
-- the list: the AI goes on remembering it.
--
-- What was said stays in ai_runs (requests, answers, reviews), campaign_plans and
-- landing_page_drafts, which now name the chat they were made in. Null: made outside a chat.
--
-- The AI's memory is shared by every chat and folder: it reads everything said since
-- ai_chat_state.cleared_at, which from now on means "when the owner last told it to forget".
--
-- Members read their own organization's rows, like ai_runs; only the API writes.

create table public.ai_chat_folders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  created_by uuid,
  created_at timestamptz not null default now()
);

create index ai_chat_folders_organization_id_idx on public.ai_chat_folders (organization_id);

create table public.ai_chats (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  folder_id uuid references public.ai_chat_folders (id) on delete set null,
  title text not null check (char_length(title) between 1 and 80),
  created_by uuid,
  archived_at timestamptz,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index ai_chats_organization_id_idx
  on public.ai_chats (organization_id, last_message_at desc);
create index ai_chats_folder_id_idx on public.ai_chats (folder_id);

revoke all on public.ai_chat_folders, public.ai_chats from anon, authenticated;
grant select on public.ai_chat_folders, public.ai_chats to authenticated;
grant select, insert, update, delete on public.ai_chat_folders to service_role;
grant select, insert, update on public.ai_chats to service_role;

alter table public.ai_chat_folders enable row level security;
alter table public.ai_chats enable row level security;

create policy "ai_chat_folders: members read their own, admins read all"
  on public.ai_chat_folders for select to authenticated
  using (
    organization_id = (select private.current_organization_id()) or (select private.is_admin())
  );

create policy "ai_chats: members read their own, admins read all"
  on public.ai_chats for select to authenticated
  using (
    organization_id = (select private.current_organization_id()) or (select private.is_admin())
  );

alter table public.ai_runs
  add column chat_id uuid references public.ai_chats (id) on delete set null;
alter table public.campaign_plans
  add column chat_id uuid references public.ai_chats (id) on delete set null;
alter table public.landing_page_drafts
  add column chat_id uuid references public.ai_chats (id) on delete set null;

create index ai_runs_chat_id_idx on public.ai_runs (chat_id, created_at desc)
  where chat_id is not null;
create index campaign_plans_chat_id_idx on public.campaign_plans (chat_id)
  where chat_id is not null;
create index landing_page_drafts_chat_id_idx on public.landing_page_drafts (chat_id)
  where chat_id is not null;

-- Customers read ai_runs through a column grant.
grant select (chat_id) on public.ai_runs to authenticated;

-- What each organization's one chat shows today becomes its first chat, so nothing disappears
-- from the page: the runs and landing pages made since it was last cleared.
insert into public.ai_chats (organization_id, title, last_message_at, created_at)
select shown.organization_id, 'Earlier conversation', max(shown.created_at), min(shown.created_at)
from (
  select organization_id, created_at from public.ai_runs
  where purpose in ('owner_request', 'suggest_changes') and status = 'succeeded'
  union all
  select organization_id, created_at from public.landing_page_drafts where status = 'draft'
) as shown
left join public.ai_chat_state as state on state.organization_id = shown.organization_id
where state.cleared_at is null or shown.created_at > state.cleared_at
group by shown.organization_id;

update public.ai_runs as run
set chat_id = chat.id
from public.ai_chats as chat
where chat.organization_id = run.organization_id
  and run.created_at >= chat.created_at
  and run.purpose in ('owner_request', 'suggest_changes')
  and run.status = 'succeeded';

update public.landing_page_drafts as page
set chat_id = chat.id
from public.ai_chats as chat
where chat.organization_id = page.organization_id
  and page.created_at >= chat.created_at
  and page.status = 'draft';
