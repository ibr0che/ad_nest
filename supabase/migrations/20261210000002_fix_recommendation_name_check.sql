-- The check on google_recommendations.resource_name used a repetition bound of 300, above
-- what Postgres regular expressions allow (255), so every insert failed. Same rule, written
-- with an unbounded repetition and a separate length limit.

alter table public.google_recommendations
  drop constraint if exists google_recommendations_resource_name_check;

alter table public.google_recommendations
  add constraint google_recommendations_resource_name_check
  check (
    resource_name ~ '^customers/\d{1,20}/recommendations/[^/\s]+$'
    and char_length(resource_name) <= 400
  );
