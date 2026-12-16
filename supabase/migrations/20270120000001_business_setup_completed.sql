-- Marks when an owner finished the business-setup tutorial.
-- Null means not finished, so every existing organization sees the tutorial once.
-- The table already grants select to signed-in users; writes go through the API.
alter table public.organizations add column business_setup_completed_at timestamptz;
