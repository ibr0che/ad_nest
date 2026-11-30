-- Ad reports: figures from ad platforms AdNest has no API connection to yet (Meta, TikTok),
-- read from CSV reports an owner exports from the platform's ads manager and uploads.
--
-- Read-only figures: AdNest cannot change anything on these platforms. Kept apart from
-- `campaigns` and `metrics_daily`, which hold Google Ads (a Google sync replaces every day in
-- its range there).
--
-- Uploading again replaces the stored days the new report covers, for that platform, in one
-- step (replace_ad_report). Members read their organization's rows; all writes go through the
-- API with the service role.

create table public.ad_report_uploads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  platform text not null check (platform in ('meta_ads', 'tiktok_ads')),
  file_name text not null check (char_length(file_name) between 1 and 255),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  date_from date not null,
  date_to date not null,
  campaigns integer not null check (campaigns >= 0),
  days integer not null check (days >= 0),
  conversion_column text check (conversion_column is null or char_length(conversion_column) <= 255),
  uploaded_by uuid,
  uploaded_at timestamptz not null default now(),
  check (date_to >= date_from)
);

create index ad_report_uploads_org_platform_idx
  on public.ad_report_uploads (organization_id, platform, uploaded_at desc);

create table public.ad_report_days (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  platform text not null check (platform in ('meta_ads', 'tiktok_ads')),
  campaign_name text not null check (char_length(campaign_name) between 1 and 500),
  date date not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  cost_micros bigint not null check (cost_micros >= 0),
  -- Null: the report had no column for it (unknown, not zero).
  impressions bigint check (impressions is null or impressions >= 0),
  clicks bigint check (clicks is null or clicks >= 0),
  conversions numeric(14, 2) check (conversions is null or conversions >= 0),
  conversion_value_micros bigint check (conversion_value_micros is null or conversion_value_micros >= 0),
  upload_id uuid references public.ad_report_uploads (id) on delete set null,
  primary key (organization_id, platform, campaign_name, date)
);

create index ad_report_days_org_platform_date_idx
  on public.ad_report_days (organization_id, platform, date);

revoke all on public.ad_report_uploads from anon, authenticated;
revoke all on public.ad_report_days from anon, authenticated;
grant select on public.ad_report_uploads to authenticated;
grant select on public.ad_report_days to authenticated;
grant select, insert, delete on public.ad_report_uploads to service_role;
grant select, insert, delete on public.ad_report_days to service_role;

alter table public.ad_report_uploads enable row level security;
alter table public.ad_report_days enable row level security;

create policy "ad_report_uploads: members read their own, admins read all"
  on public.ad_report_uploads
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );

create policy "ad_report_days: members read their own, admins read all"
  on public.ad_report_days
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );

-- Records an upload and makes the platform's stored days from date_from to date_to exactly
-- the uploaded ones, all or nothing. Refuses a currency different from what is stored.
create or replace function public.replace_ad_report(
  p_organization_id uuid,
  p_upload jsonb,
  p_days jsonb
) returns uuid
language plpgsql
set search_path = public
as $$
declare
  v_platform text := p_upload ->> 'platform';
  v_currency text := p_upload ->> 'currency';
  v_from date := (p_upload ->> 'date_from')::date;
  v_to date := (p_upload ->> 'date_to')::date;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(
    hashtextextended('ad_report:' || p_organization_id::text || ':' || v_platform, 0)
  );
  if exists (
    select 1 from public.ad_report_days
      where organization_id = p_organization_id
        and platform = v_platform
        and currency <> v_currency
  ) then
    raise exception 'ad_report_currency_mismatch';
  end if;
  delete from public.ad_report_days
    where organization_id = p_organization_id
      and platform = v_platform
      and date between v_from and v_to;
  insert into public.ad_report_uploads
    (organization_id, platform, file_name, currency, date_from, date_to, campaigns, days,
     conversion_column, uploaded_by)
    values (
      p_organization_id, v_platform, p_upload ->> 'file_name', v_currency, v_from, v_to,
      (p_upload ->> 'campaigns')::integer, (p_upload ->> 'days')::integer,
      p_upload ->> 'conversion_column', (p_upload ->> 'uploaded_by')::uuid
    )
    returning id into v_id;
  insert into public.ad_report_days
    (organization_id, platform, campaign_name, date, currency, cost_micros, impressions,
     clicks, conversions, conversion_value_micros, upload_id)
    select p_organization_id, v_platform, d.campaign_name, d.date, v_currency, d.cost_micros,
           d.impressions, d.clicks, d.conversions, d.conversion_value_micros, v_id
      from jsonb_to_recordset(p_days) as d(
        campaign_name text,
        date date,
        cost_micros bigint,
        impressions bigint,
        clicks bigint,
        conversions numeric,
        conversion_value_micros bigint
      );
  return v_id;
end;
$$;

revoke all on function public.replace_ad_report(uuid, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.replace_ad_report(uuid, jsonb, jsonb) to service_role;
