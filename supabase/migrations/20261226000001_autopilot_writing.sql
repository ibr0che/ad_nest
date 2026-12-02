-- Autopilot writing: what an owner lets Autopilot write on its own and put in the approval
-- list (it never approves any of it), and how often.
--
-- One row per organization, in its own table so the budget settings (autopilot_settings) work
-- whether or not this migration has been applied. All off by default; no row means all off.
-- Work Autopilot wrote is told apart by having no author: ad_drafts.created_by and
-- campaign_plans.created_by are null, and the request it leads to has source 'ai'.

create table public.autopilot_writing_settings (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  write_ad_ideas boolean not null default false,
  write_campaign_plans boolean not null default false,
  write_followup_ads boolean not null default false,
  max_idea_batches_per_week integer not null default 2
    check (max_idea_batches_per_week between 1 and 14),
  max_plans_per_week integer not null default 1 check (max_plans_per_week between 1 and 7),
  updated_by uuid,
  updated_at timestamptz not null default now()
);

revoke all on public.autopilot_writing_settings from anon, authenticated;
grant select on public.autopilot_writing_settings to authenticated;
grant select, insert, update on public.autopilot_writing_settings to service_role;

alter table public.autopilot_writing_settings enable row level security;

create policy "autopilot_writing_settings: members read their own, admins read all"
  on public.autopilot_writing_settings
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );
