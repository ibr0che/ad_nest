-- Owners can now change a campaign plan before it is created. The plan as AdNest's AI first
-- wrote it is kept in original_plan on the first edit, so what the AI proposed and what the
-- owner changed can be compared later (the start of AdNest's feedback record).

alter table public.campaign_plans
  add column if not exists original_plan jsonb
    check (original_plan is null or jsonb_typeof(original_plan) = 'object'),
  add column if not exists edited_at timestamptz,
  add column if not exists edited_by uuid;

alter table public.campaign_plans
  drop constraint if exists campaign_plans_original_when_edited;

alter table public.campaign_plans
  add constraint campaign_plans_original_when_edited
  check ((original_plan is null) = (edited_at is null));
