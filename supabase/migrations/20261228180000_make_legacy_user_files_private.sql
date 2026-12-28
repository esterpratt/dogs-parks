-- The users bucket only retains legacy dog photo copies. Current clients read
-- dog photos from the private dogs bucket, so public URLs are no longer needed.
-- Versions older than iOS 1.2.5 and Android 1.0.10 stop showing dog photos.
update storage.buckets set public = false where id = 'users';

-- Without this, any signed-in user could still download the retained copies.
alter policy "show photos 1ufimg_0" on storage.objects
using (
  bucket_id = 'users'
  and (select auth.uid()::text) = (storage.foldername(name))[1]
);
