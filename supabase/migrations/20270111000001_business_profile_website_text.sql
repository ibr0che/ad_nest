-- The plain text of the owner's website, read once when they ask (POST /org/business-profile/
-- website), so the AI can understand the business. Written only through the API by owners.
--
-- The text came from a web page, so the AI treats it as untrusted data, never as instructions.
-- It is cleared when the website address changes. The table's grants already cover new columns.

alter table public.business_profiles
  add column website_text text check (char_length(website_text) between 1 and 3000),
  add column website_read_at timestamptz;
