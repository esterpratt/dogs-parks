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
const containerName = 'klavhub-photo-copy-plan';
assert.equal(docker(['inspect', '--format', '{{.HostConfig.NetworkMode}}', containerName]), 'none');

// Read only the post-migration copy queue. The database has no network and no
// Storage service; this exercise verifies real source bytes and planned paths.
const jobsQuery = `SELECT coalesce(jsonb_agg(jsonb_build_object(
  'dog_id',dog_id,'image_id',image_id,'source_bucket',source_bucket,
  'source_path',source_path,'destination_bucket',destination_bucket,
  'destination_path',destination_path,'state',state)), '[]'::jsonb)
  FROM private.storage_jobs WHERE operation='COPY_LEGACY_DOG_IMAGE'`;
const jobs = JSON.parse(docker(['exec', '-e', 'PGPASSWORD=local-only-photos-2026',
  containerName, 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-Atqc', jobsQuery]));
const images = new Map(snapshot.public_tables.dog_images.map((image) => [image.id, image]));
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
