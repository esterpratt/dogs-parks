import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { SOURCE_REF, querySource } from '../staging/runtime.mjs';

// This inventory intentionally returns aggregate counts and migration names
// only. It never copies production rows, Storage paths, objects or credentials.
const publicTables = querySource(
  "BEGIN READ ONLY; SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;",
).map((row) => row.tablename);
if (publicTables.some((name) => !/^[a-z][a-z0-9_]*$/u.test(name))) {
  throw new Error('Unexpected public table name');
}
const quotedName = (name) => `'${name.replaceAll("'", "''")}'`;
const countPairs = publicTables.map(
  (name) => `${quotedName(name)}, (SELECT count(*) FROM public."${name}")`,
);
const tableCounts = querySource(
  `BEGIN READ ONLY; SELECT jsonb_build_object(${countPairs.join(',')}) AS counts;`,
)[0].counts;
const authCount = querySource(
  'BEGIN READ ONLY; SELECT count(*) AS users FROM auth.users;',
)[0].users;
const storageCounts = querySource(
  'BEGIN READ ONLY; SELECT bucket_id, count(*) AS objects FROM storage.objects GROUP BY bucket_id ORDER BY bucket_id;',
);
const appliedVersions = querySource(
  'BEGIN READ ONLY; SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;',
).map((row) => String(row.version));
const integrityCounts = querySource(`BEGIN READ ONLY;
  SELECT
    (SELECT count(*) FROM auth.users AS auth_user
      WHERE NOT EXISTS (SELECT 1 FROM public.users AS profile WHERE profile.id = auth_user.id)) AS auth_without_profile,
    (SELECT count(*) FROM public.users AS profile
      WHERE NOT EXISTS (SELECT 1 FROM auth.users AS auth_user WHERE auth_user.id = profile.id)) AS profile_without_auth,
    (SELECT count(*) FROM public.dogs AS dog WHERE dog.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.users AS profile WHERE profile.id = dog.owner)) AS active_dogs_without_owner_profile,
    (SELECT count(*) FROM public.dogs AS dog WHERE dog.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.dog_members AS member
        WHERE member.dog_id = dog.id AND member.user_id = dog.owner
          AND member.role = 'PRIMARY_OWNER')) AS active_dogs_without_matching_primary,
    (SELECT count(*) FROM public.dog_images AS image
      WHERE NOT EXISTS (SELECT 1 FROM storage.objects AS object
        WHERE object.bucket_id = image.bucket_id AND object.name = image.storage_path)) AS image_rows_without_object,
    (SELECT count(*) FROM storage.objects AS object WHERE object.bucket_id = 'users'
      AND object.name ~ '^[0-9a-f-]+/dogs/[0-9a-f-]+/(primary|other)/[^/]+$'
      AND NOT EXISTS (SELECT 1 FROM public.dog_images AS image
        WHERE image.bucket_id = object.bucket_id AND image.storage_path = object.name)) AS legacy_dog_objects_without_image_row;
`)[0];
const untrackedLegacyObjectGroups = querySource(`BEGIN READ ONLY;
  SELECT
    CASE WHEN dog.id IS NULL THEN 'missing_dog'
      WHEN dog.deleted_at IS NOT NULL THEN 'soft_deleted_dog'
      ELSE 'active_dog' END AS dog_state,
    count(*) AS objects,
    count(*) FILTER (WHERE dog.id IS NOT NULL
      AND split_part(object.name, '/', 1) <> dog.owner::text) AS owner_folder_mismatches
  FROM storage.objects AS object
  LEFT JOIN public.dogs AS dog ON dog.id::text = split_part(object.name, '/', 3)
  WHERE object.bucket_id = 'users'
    AND object.name ~ '^[0-9a-f-]+/dogs/[0-9a-f-]+/(primary|other)/[^/]+$'
    AND NOT EXISTS (SELECT 1 FROM public.dog_images AS image
      WHERE image.bucket_id = object.bucket_id AND image.storage_path = object.name)
  GROUP BY 1 ORDER BY 1;
`);
const activeUntrackedPhotoContext = querySource(`BEGIN READ ONLY;
  SELECT count(*) AS untracked_objects,
    count(*) FILTER (WHERE split_part(object.name, '/', 4) = 'primary') AS primary_folder_objects,
    max((SELECT count(*) FROM public.dog_images AS image WHERE image.dog_id = dog.id)) AS existing_image_rows
  FROM storage.objects AS object
  JOIN public.dogs AS dog ON dog.id::text = split_part(object.name, '/', 3)
  WHERE dog.deleted_at IS NULL AND object.bucket_id = 'users'
    AND object.name ~ '^[0-9a-f-]+/dogs/[0-9a-f-]+/(primary|other)/[^/]+$'
    AND NOT EXISTS (SELECT 1 FROM public.dog_images AS image
      WHERE image.bucket_id = object.bucket_id AND image.storage_path = object.name);
`)[0];

const applied = new Set(appliedVersions);
const pendingMigrations = readdirSync('supabase/migrations')
  .filter((name) => name.endsWith('.sql') && !applied.has(name.slice(0, 14)))
  .sort()
  .map((name) => ({
    name,
    sha256: createHash('sha256')
      .update(readFileSync(resolve('supabase/migrations', name)))
      .digest('hex'),
  }));

console.log(JSON.stringify({
  sourceRef: SOURCE_REF,
  checkedAt: new Date().toISOString(),
  publicTableCounts: tableCounts,
  authUsers: authCount,
  storageCounts,
  integrityCounts,
  untrackedLegacyObjectGroups,
  activeUntrackedPhotoContext,
  appliedVersions,
  pendingMigrations,
}, null, 2));
