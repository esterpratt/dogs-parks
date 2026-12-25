import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, copyFileSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';

const privateRoot = realpathSync(resolve('.private/production-readiness'));
const sessionDirectory = realpathSync(resolve(process.argv[2] ?? ''));
assert.ok(sessionDirectory.startsWith(`${privateRoot}${sep}`));
const manifest = JSON.parse(readFileSync(resolve(sessionDirectory, 'manifest.json'), 'utf8'));
const snapshot = JSON.parse(readFileSync(resolve(sessionDirectory, 'records.json'), 'utf8'));
const docker = (argumentsList) => execFileSync('docker', argumentsList,
  { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }).trim();
const containerName = process.argv[3] ?? 'klavhub-photo-copy-plan';
const afterReconciliation = process.argv[4] === '--after-reconciliation';
assert.match(containerName, /^klavhub-[a-z0-9-]+$/u);
assert.equal(docker(['inspect', '--format', '{{.HostConfig.NetworkMode}}', containerName]), 'none');

// Read only the post-migration copy queue. The database has no network and no
// Storage service; this exercise verifies real source bytes and planned paths.
const jobsQuery = `SELECT coalesce(jsonb_agg(jsonb_build_object(
  'dog_id',dog_id,'image_id',image_id,'source_bucket',source_bucket,
  'source_path',source_path,'destination_bucket',destination_bucket,
  'destination_path',destination_path,'state',state)), '[]'::jsonb)
  FROM private.storage_jobs WHERE operation='COPY_LEGACY_DOG_IMAGE'`;
const localPassword = process.argv[3] ? 'local-only-restore-2026' : 'local-only-photos-2026';
const jobs = JSON.parse(docker(['exec', '-e', `PGPASSWORD=${localPassword}`,
  containerName, 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-Atqc', jobsQuery]));
const sourceImages = snapshot.public_tables.dog_images;
const restoredImages = afterReconciliation
  ? JSON.parse(docker(['exec', '-e', `PGPASSWORD=${localPassword}`, containerName,
    'psql', '-U', 'supabase_admin', '-d', 'postgres', '-Atqc',
    "SELECT coalesce(json_agg(json_build_object('id', id, 'dog_id', dog_id, 'bucket_id', bucket_id, 'storage_path', storage_path)), '[]') FROM public.dog_images WHERE bucket_id='users' AND deleted_at IS NULL;"]))
  : sourceImages;
const images = new Map(restoredImages.map((image) => [image.id, image]));
if (afterReconciliation) {
  // Every previous image remains paired with its original source. Additional
  // rows must correspond exactly to real legacy objects for active solo dogs.
  for (const original of sourceImages) {
    const restored = images.get(original.id);
    assert.ok(restored && restored.storage_path === original.storage_path &&
      restored.dog_id === original.dog_id && restored.bucket_id === original.bucket_id);
  }
  const existingPaths = new Set(sourceImages.map((image) => image.storage_path));
  const activeDogs = new Map(snapshot.public_tables.dogs
    .filter((dog) => dog.deleted_at === null).map((dog) => [dog.id, dog]));
  const expectedAdditional = new Set(snapshot.storage_objects.flatMap((object) => {
    const match = object.bucket_id === 'users'
      ? object.name.match(/^([0-9a-f-]{36})\/dogs\/([0-9a-f-]{36})\/(primary|other)\/[^/]+$/u)
      : null;
    const dog = match && activeDogs.get(match[2]);
    if (!dog || dog.owner !== match[1] || existingPaths.has(object.name)) {
      return [];
    }
    return [object.name];
  }));
  for (const image of restoredImages.filter((image) => !sourceImages.some((original) => original.id === image.id))) {
    assert.ok(expectedAdditional.delete(image.storage_path), 'Unexpected reconciled source');
  }
  assert.equal(expectedAdditional.size, 0, 'A newly uploaded legacy photo is still missing');
  const checks = JSON.parse(docker(['exec', '-e', `PGPASSWORD=${localPassword}`, containerName,
    'psql', '-U', 'supabase_admin', '-d', 'postgres', '-Atqc',
    `SELECT json_build_object(
      'over_capacity', (SELECT count(*) FROM public.dogs d WHERE d.lifecycle_state='ACTIVE'
        AND (SELECT count(*) FROM public.dog_images i WHERE i.dog_id=d.id AND i.deleted_at IS NULL) > 6),
      'invalid_primary', (SELECT count(*) FROM public.dogs d WHERE d.lifecycle_state='ACTIVE'
        AND EXISTS (SELECT 1 FROM public.dog_images i WHERE i.dog_id=d.id AND i.deleted_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM public.dog_images i WHERE i.id=d.primary_image_id AND i.dog_id=d.id AND i.deleted_at IS NULL)))`]));
  assert.equal(checks.over_capacity, 0);
  assert.equal(checks.invalid_primary, 0);
}
const objects = new Map(manifest.copiedObjects.map((object) =>
  [`${object.bucket}\0${object.path}`, object]));
assert.equal(jobs.length, images.size, 'Copy-job count differs from legacy image count');
const destinationPaths = new Set();
const restoredDirectory = resolve(sessionDirectory, 'rehearsed-dog-objects');
mkdirSync(restoredDirectory, { mode: 0o700 });

let copiedBytes = 0;
for (const job of jobs) {
  const image = images.get(job.image_id);
  assert.ok(image, 'A copy job has no source image');
  assert.ok(job.source_bucket === image.bucket_id &&
    job.source_path === image.storage_path && job.dog_id === image.dog_id,
  'A copy job differs from the image source');
  assert.ok(job.destination_bucket === 'dogs' && job.state === 'PENDING',
    'A copy job has an unexpected destination or state');
  assert.ok(job.destination_path.startsWith(`${job.dog_id}/${job.image_id}.`),
    'A copy job has an unexpected destination path');
  assert.ok(!destinationPaths.has(job.destination_path), 'Copy destination collision');
  destinationPaths.add(job.destination_path);
  const sourceObject = objects.get(`${job.source_bucket}\0${job.source_path}`);
  assert.ok(sourceObject, 'A copy job source was absent from the private file snapshot');
  const sourceFile = resolve(sessionDirectory, 'objects', sourceObject.localName);
  assert.equal(statSync(sourceFile).mode & 0o777, 0o600);
  const targetName = `${createHash('sha256').update(job.destination_path).digest('hex')}.bin`;
  const targetFile = resolve(restoredDirectory, targetName);
  copyFileSync(sourceFile, targetFile, constants.COPYFILE_EXCL);
  const bytes = readFileSync(targetFile);
  assert.ok(bytes.length === sourceObject.bytes &&
    createHash('sha256').update(bytes).digest('hex') === sourceObject.sha256,
  'Planned photo copy differs from its source');
  assert.equal(statSync(targetFile).mode & 0o777, 0o600);
  copiedBytes += bytes.length;
}

console.log(JSON.stringify({ plannedCopies: jobs.length, uniqueDestinations: destinationPaths.size,
  copiedBytes, checksums: 'matched private source files',
  limitation: 'file-level rehearsal; Storage API and worker not invoked' }));
