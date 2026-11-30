-- Profile pictures.
--
-- A profile keeps only the path of its picture in the `avatars` Storage bucket,
-- `<user id>/<random id>.<png|jpg|webp>`. The API uploads every picture with the service
-- role, after checking from the file's own bytes that it is a PNG, JPEG or WebP image no
-- larger than 1 MB; a new picture always gets a new path.
--
-- The bucket is public for reading, so a picture shows wherever its address is used, the
-- way profile pictures usually work. The address includes a random id, so it cannot be
-- guessed, and no policy lets anyone list the bucket or write to it: signed-in users and
-- visitors have no Storage rights here at all, only the API does.

alter table public.profiles
  add column if not exists avatar_path text
    constraint profiles_avatar_path_format check (
      avatar_path is null
      or avatar_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp)$'
    );

-- Profiles are readable through a table-wide grant, so members of an organization see each
-- other's pictures, as they see each other's names.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 1000000, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
