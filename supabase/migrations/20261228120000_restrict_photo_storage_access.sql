-- Photo access was wider than designed. The dogs bucket was created outside the
-- migrations as public, so its Storage policies were bypassed by public URLs.
-- Clients already read dog photos through short-lived signed URLs.
update storage.buckets set public = false where id = 'dogs';

-- Guests could read every active photo path. Dog pages require a signed-in user.
alter policy dog_images_select_active on public.dog_images to authenticated;
revoke select on table public.dog_images from anon;

-- Any signed-in user could overwrite or move another person's park photo.
-- Clients only add new park files, so no update policy is needed.
drop policy if exists "allow update parks to auth users 1rdbd5_1" on storage.objects;

-- Retained legacy dog photos stay readable to signed-in older clients, but guests
-- can no longer list them. Writes are limited to the user's own folder; the
-- separate legacy photo guard continues to apply.
alter policy "show photos 1ufimg_0" on storage.objects to authenticated;
alter policy "upload photos 1ufimg_0" on storage.objects
with check (
  bucket_id = 'users'
  and (select auth.uid()::text) = (storage.foldername(name))[1]
);
alter policy "upload photos 1ufimg_1" on storage.objects
using (
  bucket_id = 'users'
  and (select auth.uid()::text) = (storage.foldername(name))[1]
)
with check (
  bucket_id = 'users'
  and (select auth.uid()::text) = (storage.foldername(name))[1]
);
