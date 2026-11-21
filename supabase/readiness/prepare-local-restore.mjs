import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';

const privateRoot = realpathSync(resolve('.private/production-readiness'));
const sessionDirectory = realpathSync(resolve(process.argv[2] ?? ''));
assert.ok(sessionDirectory.startsWith(`${privateRoot}${sep}`));
assert.equal(statSync(sessionDirectory).mode & 0o777, 0o700);

const manifest = JSON.parse(readFileSync(resolve(sessionDirectory, 'manifest.json'), 'utf8'));
const recordBytes = readFileSync(resolve(sessionDirectory, 'records.json'));
assert.equal(createHash('sha256').update(recordBytes).digest('hex'), manifest.recordsSha256);
const snapshot = JSON.parse(recordBytes.toString());
const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const identifier = (value) => `"${value.replaceAll('"', '""')}"`;
const restoreStatements = [
  'BEGIN;',
  // This isolated fixture contains no live sessions or outbound services.
  // Disable triggers during loading, then verify links explicitly afterwards.
  'SET LOCAL session_replication_role = replica;',
  `INSERT INTO auth.users (id, email, created_at, raw_app_meta_data, raw_user_meta_data)
   SELECT id, email, created_at, raw_app_meta_data, raw_user_meta_data
   FROM jsonb_populate_recordset(NULL::auth.users, ${quote(JSON.stringify(snapshot.auth_links))}::jsonb);`,
];

for (const [tableName, rows] of Object.entries(snapshot.public_tables)) {
  if (rows.length === 0) {
    continue;
  }
  // Enumerate source columns so local defaults cannot silently replace data.
  // The reviewed local schema computes these friendship keys itself.
  const columns = Object.keys(rows[0]).filter((columnName) =>
    !(tableName === 'friendships' && ['user_low', 'user_high'].includes(columnName)));
  const columnList = columns.map(identifier).join(', ');
  restoreStatements.push(`INSERT INTO public.${identifier(tableName)} (${columnList})
    SELECT ${columnList} FROM jsonb_populate_recordset(NULL::public.${identifier(tableName)},
      ${quote(JSON.stringify(rows))}::jsonb);`);
}

for (const bucketName of new Set(snapshot.storage_objects.map((object) => object.bucket_id))) {
  restoreStatements.push(`INSERT INTO storage.buckets (id, name) VALUES (${quote(bucketName)}, ${quote(bucketName)});`);
}
restoreStatements.push(`INSERT INTO storage.objects (bucket_id, name, metadata, created_at, updated_at)
  SELECT bucket_id, name, metadata, created_at, updated_at
  FROM jsonb_populate_recordset(NULL::storage.objects,
    ${quote(JSON.stringify(snapshot.storage_objects))}::jsonb);`);
restoreStatements.push('COMMIT;');

const outputPath = resolve(sessionDirectory, 'local-restore.sql');
writeFileSync(outputPath, `${restoreStatements.join('\n')}\n`, { mode: 0o600, flag: 'wx' });
console.log(JSON.stringify({ tables: Object.keys(snapshot.public_tables).length,
  rows: Object.values(snapshot.public_tables).reduce((sum, rows) => sum + rows.length, 0),
  authLinks: snapshot.auth_links.length, storageObjects: snapshot.storage_objects.length,
  output: 'private local-restore.sql' }));
