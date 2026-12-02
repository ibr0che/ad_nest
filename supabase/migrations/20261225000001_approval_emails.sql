-- Approval emails: whether an organization's owners get AdNest's daily email about changes
-- waiting for their approval, and when the last one was sent.
--
-- One row per organization, created the first time an email is due or an owner changes the
-- setting. No row means "on, never sent". The worker claims an email by moving last_sent_at
-- forward only when it is still older than a day, so two workers never send the same one.
-- Emails are sent only when the API has an email service configured (RESEND_API_KEY).

create table public.approval_email_settings (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  enabled boolean not null default true,
  last_sent_at timestamptz,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

revoke all on public.approval_email_settings from anon, authenticated;
grant select on public.approval_email_settings to authenticated;
grant select, insert, update on public.approval_email_settings to service_role;

alter table public.approval_email_settings enable row level security;

create policy "approval_email_settings: members read their own, admins read all"
  on public.approval_email_settings
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );
