-- Software sold by subscription is its own kind of business: its ads lead to sign-ups or
-- trials, then paying customers, so the Overview's money flow follows those steps.

alter table public.business_profiles
  drop constraint if exists business_profiles_business_type_check;

alter table public.business_profiles
  add constraint business_profiles_business_type_check
    check (business_type in ('online_store', 'local_service', 'lead_generation', 'saas', 'other'));
