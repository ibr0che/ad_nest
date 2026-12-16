-- Landing pages for businesses without a store product (a service business, such as an
-- insurance agency): a page written from the business profile and the website's text, whose
-- button leads to the website saved in Settings. Such a page has no product.

alter table public.landing_page_drafts
  alter column product_id drop not null;
