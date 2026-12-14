-- Vector search over AdNest's own Google Ads knowledge (2026-12-13, the owner's request).
--
-- The knowledge itself stays in the repository (apps/api/src/knowledge/entries.ts), reviewed
-- like code. This table holds only each entry's embedding, so the API can find the entries
-- closest in meaning to what an owner asked. The API fills and refreshes it by itself.
--
-- No customer data: nothing an owner types is stored here, and the rows belong to no
-- organization. Server only, so no grant to signed-in users and no policy.
--
-- One row per entry and embedding model: vectors of different models cannot be compared, and
-- may differ in length, so the column has no fixed length. With a few dozen rows a plain scan
-- is exact and fast; an index would need a fixed length.

create extension if not exists vector with schema extensions;

create table public.knowledge_embeddings (
  entry_id text not null,
  model text not null,
  -- SHA-256 of the text that was embedded: a changed entry is embedded again.
  content_hash text not null,
  embedding extensions.vector not null,
  updated_at timestamptz not null default now(),
  primary key (model, entry_id)
);

revoke all on public.knowledge_embeddings from anon, authenticated;
grant select, insert, update on public.knowledge_embeddings to service_role;

alter table public.knowledge_embeddings enable row level security;

-- The entries closest in meaning to the query, nearest first. `p_entry_ids` are the entries
-- the calling API knows, so one removed from the repository never takes a place.
create function public.match_knowledge(
  p_model text,
  p_embedding extensions.vector,
  p_entry_ids text[],
  p_limit integer
)
returns table (entry_id text, similarity double precision)
language sql
stable
security invoker
set search_path = ''
as $$
  select k.entry_id, 1 - (k.embedding operator(extensions.<=>) p_embedding)
    from public.knowledge_embeddings as k
   where k.model = p_model
     and k.entry_id = any (p_entry_ids)
   order by k.embedding operator(extensions.<=>) p_embedding
   limit p_limit;
$$;

revoke all on function public.match_knowledge(text, extensions.vector, text[], integer)
  from public, anon, authenticated;
grant execute on function public.match_knowledge(text, extensions.vector, text[], integer)
  to service_role;
