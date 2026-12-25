import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';

const privateRoot = realpathSync(resolve('.private/production-readiness'));
const sessionDirectory = realpathSync(resolve(process.argv[2] ?? ''));
assert.ok(sessionDirectory.startsWith(`${privateRoot}${sep}`));
const snapshot = JSON.parse(readFileSync(resolve(sessionDirectory, 'records.json'), 'utf8'));
const containerName = process.argv[3];
assert.match(containerName, /^[a-z0-9][a-z0-9-]*$/u);
const afterMigrations = process.argv[4] === '--after-migrations';
assert.ok(process.argv[4] === undefined || afterMigrations);
const expectedCounts = Object.fromEntries(Object.entries(snapshot.public_tables)
  .map(([tableName, rows]) => [tableName, rows.length]));
// A dog created by a legacy client may have no prototype primary membership.
// The foundation migration backfills it while retaining existing row IDs.
const missingPrimaryDogs = afterMigrations ? snapshot.public_tables.dogs.filter((dog) =>
  dog.deleted_at === null && !snapshot.public_tables.dog_members.some((member) =>
    member.dog_id === dog.id && (member.role === 'PRIMARY_OWNER' || member.user_id === dog.owner))) : [];
expectedCounts.dog_members += missingPrimaryDogs.length;
const countEntries = Object.keys(expectedCounts).map((tableName) => {
  assert.match(tableName, /^[a-z_]+$/u);
  return `'${tableName}', (SELECT count(*) FROM public."${tableName}")`;
});
const query = `SELECT jsonb_build_object(${countEntries.join(', ')},
  'auth_links', (SELECT count(*) FROM auth.users),
  'storage_objects', (SELECT count(*) FROM storage.objects),
  'image_without_object', (SELECT count(*) FROM public.dog_images image
    LEFT JOIN storage.objects object ON object.bucket_id=image.bucket_id
      AND object.name=image.storage_path WHERE object.id IS NULL),
  'member_without_dog', (SELECT count(*) FROM public.dog_members member
    LEFT JOIN public.dogs dog ON dog.id=member.dog_id WHERE dog.id IS NULL),
  'member_without_auth', (SELECT count(*) FROM public.dog_members member
    LEFT JOIN auth.users account ON account.id=member.user_id WHERE account.id IS NULL),
  'owner_without_auth', (SELECT count(*) FROM public.dogs dog
    LEFT JOIN auth.users account ON account.id=dog.owner
    WHERE dog.owner IS NOT NULL AND account.id IS NULL),
  'profile_without_auth', (SELECT count(*) FROM public.users profile
    LEFT JOIN auth.users account ON account.id=profile.id WHERE account.id IS NULL))`;
// Only aggregate results leave the isolated database process.
const output = execFileSync('docker', ['exec', '-e', 'PGPASSWORD=local-only-restore-2026',
  containerName, 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-Atqc', query],
{ encoding: 'utf8' });
const actual = JSON.parse(output);
for (const [tableName, expected] of Object.entries(expectedCounts)) {
  assert.equal(actual[tableName], expected, `Count differs for ${tableName}`);
}
assert.equal(actual.auth_links, snapshot.auth_links.length);
assert.equal(actual.storage_objects, snapshot.storage_objects.length);
for (const key of ['image_without_object', 'member_without_dog', 'member_without_auth',
  'owner_without_auth', 'profile_without_auth']) {
  assert.equal(actual[key], 0, `Broken relation: ${key}`);
}

// Count equality alone can hide altered values. Compare every saved public
// column after PostgreSQL has serialized the restored rows back to JSON.
const canonicalValue = (value) => {
  if (Array.isArray(value)) {
    return value.map(canonicalValue);
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([left], [right]) =>
      left.localeCompare(right)).map(([key, entry]) => [key, canonicalValue(entry)]));
  }
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:/u.test(value)) {
    return new Date(value).toISOString();
  }
  return value;
};
const compareRows = (tableName, expectedRows, sourceName) => {
  const rowQuery = `SELECT coalesce(jsonb_agg(to_jsonb(row)), '[]'::jsonb) FROM ${sourceName} row`;
  const rowOutput = execFileSync('docker', ['exec', '-e', 'PGPASSWORD=local-only-restore-2026',
    containerName, 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-Atqc', rowQuery],
  { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
  const allRestoredRows = JSON.parse(rowOutput);
  const expectedIds = new Set(expectedRows.map((row) => row.id));
  const restoredRows = afterMigrations && tableName === 'dog_members'
    ? allRestoredRows.filter((row) => expectedIds.has(row.id)) : allRestoredRows;
  assert.equal(restoredRows.length, expectedRows.length, `Row count differs for ${tableName}`);
  const removedColumns = afterMigrations && tableName === 'dog_images'
    ? ['is_primary'] : afterMigrations && tableName === 'dog_members' ? ['created_at'] : [];
  const project = (row) => Object.fromEntries(Object.keys(expectedRows[0] ?? {})
    .filter((key) => !removedColumns.includes(key))
    .map((key) => [key, row[key]]));
  const expected = expectedRows.map((row) => JSON.stringify(canonicalValue(project(
    afterMigrations && tableName === 'dog_members' && row.role === 'EDITOR'
      ? { ...row, role: 'CO_OWNER' } : row
  )))).sort();
  const restored = restoredRows.map((row) => JSON.stringify(canonicalValue(project(row)))).sort();
  assert.ok(restored.every((row, index) => row === expected[index]),
    `Restored values differ for ${tableName}`);
};
for (const [tableName, rows] of Object.entries(snapshot.public_tables)) {
  compareRows(tableName, rows, `public."${tableName}"`);
}
// The local Auth fixture has no deleted_at column. That source field remains
// in the private snapshot but cannot be checked against this simplified DB.
compareRows('auth.users', snapshot.auth_links.map(({ deleted_at, ...link }) => link), 'auth.users');
compareRows('storage.objects', snapshot.storage_objects, 'storage.objects');
if (afterMigrations) {
  const ownershipViolations = execFileSync('docker', ['exec', '-e',
    'PGPASSWORD=local-only-restore-2026', containerName, 'psql',
    '-U', 'supabase_admin', '-d', 'postgres', '-Atqc',
    `SELECT count(*) FROM public.dogs d WHERE d.lifecycle_state='ACTIVE'
      AND (SELECT count(*) FROM public.dog_members m WHERE m.dog_id=d.id
        AND m.role='PRIMARY_OWNER' AND m.left_at IS NULL AND m.user_id=d.owner) <> 1;`],
  { encoding: 'utf8' });
  assert.equal(Number(ownershipViolations), 0, 'Active dogs without a matching primary membership');
  // The migration moves primary selection to dogs and renames membership time.
  const primaryOutput = execFileSync('docker', ['exec', '-e',
    'PGPASSWORD=local-only-restore-2026', containerName, 'psql', '-U', 'supabase_admin',
    '-d', 'postgres', '-Atqc',
    "SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'primary_image_id',primary_image_id)), '[]'::jsonb) FROM public.dogs"],
  { encoding: 'utf8' });
  const primaryByDog = new Map(JSON.parse(primaryOutput)
    .map((dog) => [dog.id, dog.primary_image_id]));
  for (const image of snapshot.public_tables.dog_images.filter((row) => row.is_primary)) {
    assert.equal(primaryByDog.get(image.dog_id), image.id,
      'A legacy primary image was not retained');
  }
  const migrationQuery = `SELECT jsonb_build_object(
    'legacy_images', (SELECT count(*) FROM public.dog_images WHERE bucket_id='users'),
    'copy_jobs', (SELECT count(*) FROM private.storage_jobs
      WHERE operation='COPY_LEGACY_DOG_IMAGE' AND state='PENDING'),
    'enabled_flags', (SELECT count(*) FROM public.app_feature_compatibility WHERE enabled))`;
  const migrationOutput = execFileSync('docker', ['exec', '-e',
    'PGPASSWORD=local-only-restore-2026', containerName, 'psql', '-U', 'supabase_admin',
    '-d', 'postgres', '-Atqc', migrationQuery], { encoding: 'utf8' });
  const migrationState = JSON.parse(migrationOutput);
  assert.equal(migrationState.legacy_images, snapshot.public_tables.dog_images.length);
  assert.equal(migrationState.copy_jobs, snapshot.public_tables.dog_images.length);
  assert.equal(migrationState.enabled_flags, 0);
  const memberOutput = execFileSync('docker', ['exec', '-e',
    'PGPASSWORD=local-only-restore-2026', containerName, 'psql', '-U', 'supabase_admin',
    '-d', 'postgres', '-Atqc',
    "SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'joined_at',joined_at)), '[]'::jsonb) FROM public.dog_members"],
  { encoding: 'utf8' });
  const joinedAtById = new Map(JSON.parse(memberOutput)
    .map((member) => [member.id, member.joined_at]));
  for (const member of snapshot.public_tables.dog_members) {
    assert.equal(canonicalValue(joinedAtById.get(member.id)), canonicalValue(member.created_at),
      'Membership join time was not retained');
  }
}
console.log(JSON.stringify({ publicTables: Object.keys(expectedCounts).length,
  publicRows: Object.values(expectedCounts).reduce((sum, count) => sum + count, 0),
  authLinks: actual.auth_links, storageObjects: actual.storage_objects,
  backfilledOwners: missingPrimaryDogs.length,
  checkedRelations: 5, restoredRowValues: 'verified except Auth deleted_at',
  migrationState: afterMigrations ? 'legacy images queued; ownership disabled' : 'not applied',
  result: 'verified' }));
