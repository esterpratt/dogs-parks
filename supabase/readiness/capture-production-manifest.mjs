import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { SOURCE_REF, cli, querySource } from '../staging/runtime.mjs';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const quoteSql = (value) => `'${value.replaceAll("'", "''")}'`;
const privateRoot = resolve('.private/production-readiness');

// The linked-ref guard and READ ONLY transaction protect the source. Keep the
// full SQL snapshot and every downloaded object in a private, ignored folder.
const tables = querySource(
  "BEGIN READ ONLY; SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;",
).map((row) => row.tablename);
if (tables.some((name) => !/^[a-z][a-z0-9_]*$/u.test(name))) {
  throw new Error('Unexpected public table name');
}
const tablePairs = tables.map(
  (name) => `${quoteSql(name)}, (SELECT coalesce(jsonb_agg(to_jsonb(record) ORDER BY to_jsonb(record)::text), '[]'::jsonb) FROM public."${name}" AS record)`,
);
const snapshot = querySource(`BEGIN READ ONLY;
  SELECT jsonb_build_object(
    'source_ref', ${quoteSql(SOURCE_REF)},
    'snapshot_at', now(),
    'public_tables', jsonb_build_object(${tablePairs.join(',')}),
    'auth_links', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', id, 'email', email, 'created_at', created_at,
      'deleted_at', deleted_at, 'raw_app_meta_data', raw_app_meta_data,
      'raw_user_meta_data', raw_user_meta_data
    ) ORDER BY id), '[]'::jsonb) FROM auth.users),
    'storage_objects', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'bucket_id', bucket_id, 'name', name, 'metadata', metadata,
      'created_at', created_at, 'updated_at', updated_at
    ) ORDER BY bucket_id, name), '[]'::jsonb) FROM storage.objects)
  ) AS snapshot;
`)[0].snapshot;
if (snapshot.source_ref !== SOURCE_REF) {
  throw new Error('Source ref mismatch in snapshot');
}

const { keys } = cli([
  'projects', 'api-keys', '--project-ref', SOURCE_REF, '--reveal',
  '--output-format', 'json',
]);
const serviceKey = keys.find((key) => key.name === 'service_role')?.api_key;
if (!serviceKey) {
  throw new Error('Production service-role key is unavailable');
}
const claims = JSON.parse(
  Buffer.from(serviceKey.split('.')[1], 'base64url').toString(),
);
if (claims.ref !== SOURCE_REF || claims.role !== 'service_role') {
  throw new Error('Production service-role key identity mismatch');
}
const sourceClient = createClient(`https://${SOURCE_REF}.supabase.co`, serviceKey, {
  auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
});

const sessionName = `snapshot-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID()}`;
mkdirSync(privateRoot, { recursive: true, mode: 0o700 });
chmodSync(privateRoot, 0o700);
const sessionDirectory = resolve(privateRoot, sessionName);
const objectDirectory = resolve(sessionDirectory, 'objects');
mkdirSync(objectDirectory, { recursive: true, mode: 0o700 });
chmodSync(sessionDirectory, 0o700);
chmodSync(objectDirectory, 0o700);

const writePrivate = (filename, value) => {
  writeFileSync(filename, value, { flag: 'wx', mode: 0o600 });
  chmodSync(filename, 0o600);
};
writePrivate(resolve(sessionDirectory, 'records.json'), JSON.stringify(snapshot));

const copiedObjects = [];
for (const object of snapshot.storage_objects) {
  const bucket = object.bucket_id;
  const path = object.name;
  const localName = `${sha256(`${bucket}\0${path}`)}.bin`;
  const { data, error } = await sourceClient.storage.from(bucket).download(path);
  if (error || !data) {
    copiedObjects.push({ bucket, path, error: error?.statusCode ?? error?.name ?? 'download_failed' });
    continue;
  }
  const bytes = Buffer.from(await data.arrayBuffer());
  const checksum = sha256(bytes);
  const localPath = resolve(objectDirectory, localName);
  writePrivate(localPath, bytes);
  if (sha256(readFileSync(localPath)) !== checksum) {
    throw new Error('Local object checksum verification failed');
  }
  copiedObjects.push({ bucket, path, localName, bytes: bytes.length, sha256: checksum });
}

// Re-read object metadata after downloads so a concurrent Storage change is
// reported as a moving snapshot rather than mistaken for stable preservation.
const afterObjects = querySource(`BEGIN READ ONLY;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'bucket_id', bucket_id, 'name', name, 'metadata', metadata,
    'created_at', created_at, 'updated_at', updated_at
  ) ORDER BY bucket_id, name), '[]'::jsonb) AS objects FROM storage.objects;
`)[0].objects;
const storageMetadataStable = JSON.stringify(afterObjects) === JSON.stringify(snapshot.storage_objects);
const publicTableCounts = Object.fromEntries(
  tables.map((name) => [name, snapshot.public_tables[name].length]),
);
const failedDownloads = copiedObjects.filter((object) => object.error).length;
const manifest = {
  sourceRef: SOURCE_REF,
  snapshotAt: snapshot.snapshot_at,
  completedAt: new Date().toISOString(),
  publicTableCounts,
  authLinks: snapshot.auth_links.length,
  storageObjects: snapshot.storage_objects.length,
  copiedObjects,
  failedDownloads,
  storageMetadataStable,
  recordsSha256: sha256(readFileSync(resolve(sessionDirectory, 'records.json'))),
};
writePrivate(resolve(sessionDirectory, 'manifest.json'), JSON.stringify(manifest, null, 2));

console.log(JSON.stringify({
  sourceRef: SOURCE_REF,
  publicTables: tables.length,
  publicRows: Object.values(publicTableCounts).reduce((sum, count) => sum + count, 0),
  authLinks: manifest.authLinks,
  storageObjects: manifest.storageObjects,
  copiedObjects: copiedObjects.length - failedDownloads,
  failedDownloads,
  storageMetadataStable,
  privateDirectory: sessionDirectory,
}));
if (failedDownloads > 0 || !storageMetadataStable) {
  process.exitCode = 1;
}
