import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import {
  STAGING_REF,
  assertStaging,
  queryStaging,
  readPrivate,
  requireSuccess,
  savePrivate,
  stagingClient,
  stagingKeys,
} from './runtime.mjs';

// Use only a disposable dog owned by the existing marked synthetic account.
// The first worker pass must fail on a missing source, then copy it on retry.
assertStaging();
const before = queryStaging(`BEGIN READ ONLY;
  SELECT count(*) AS unfinished_jobs FROM private.storage_jobs
  WHERE state <> 'COMPLETED';
  COMMIT;`)[0];
assert.equal(Number(before.unfinished_jobs), 0, 'Review existing jobs first');

const fixtures = readPrivate('synthetic-fixtures.json');
assert.equal(fixtures.stagingRef, STAGING_REF);
const account = fixtures.accounts.primary;
const { anon, service, workerService } = stagingKeys();
const owner = stagingClient(anon);
const admin = stagingClient(service);
const login = requireSuccess(await owner.auth.signInWithPassword({
  email: account.email,
  password: account.password,
}), 'Synthetic owner login');
assert.equal(login.user.id, account.id);
assert.equal(login.user.app_metadata.staging_fixture, 'synthetic');

const imageId = randomUUID();
const jobId = randomUUID();
const sourceBytes = new TextEncoder().encode(`disposable worker photo ${randomUUID()}`);
const checksum = createHash('sha256').update(sourceBytes).digest('hex');
let dogId;
let sourcePath;
let destinationPath;
let metadataCreated = false;
let sourceUploaded = false;

const jobState = () => queryStaging(`BEGIN READ ONLY;
  SELECT state, attempts, available_at, updated_at, error_code, checksum, expected_size
  FROM private.storage_jobs WHERE id = '${jobId}';
  COMMIT;`)[0];

const invokeWorker = async () => {
  const response = await fetch(
    `https://${STAGING_REF}.supabase.co/functions/v1/process-dog-storage-jobs`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${workerService}`,
        apikey: workerService,
        'Content-Type': 'application/json',
      },
      body: '{}',
    },
  );
  assert.equal(response.status, 200, 'Staging worker response');
  return response.json();
};

try {
  const dog = requireSuccess(await owner.from('dogs').insert({
    owner: account.id,
    name: 'Disposable worker copy retry',
    birthday: '2020-01-01',
  }).select('id').single(), 'Disposable solo dog');
  dogId = dog.id;
  sourcePath = `${account.id}/dogs/${dogId}/primary/worker-retry.jpg`;
  destinationPath = `${dogId}/${imageId}.jpg`;
  savePrivate('worker-copy-retry-fixture.json', {
    stagingRef: STAGING_REF, dogId, imageId, jobId, sourcePath, destinationPath,
  });

  // These literal identifiers and paths are generated UUIDs, never user input.
  queryStaging(`BEGIN;
    INSERT INTO public.dog_images (id, dog_id, bucket_id, storage_path)
    VALUES ('${imageId}', '${dogId}', 'users', '${sourcePath}');
    UPDATE public.dogs SET primary_image_id = '${imageId}' WHERE id = '${dogId}';
    INSERT INTO private.storage_jobs
      (id, operation, dog_id, image_id, source_bucket, source_path,
       destination_bucket, destination_path)
    VALUES ('${jobId}', 'COPY_LEGACY_DOG_IMAGE', '${dogId}', '${imageId}',
      'users', '${sourcePath}', 'dogs', '${destinationPath}');
    COMMIT;`);
  metadataCreated = true;

  const failedRun = await invokeWorker();
  assert.equal(failedRun.claimed, 1);
  assert.equal(failedRun.completed, 0);
  assert.equal(failedRun.failed, 1);
  const failedJob = jobState();
  assert.equal(failedJob.state, 'PENDING');
  assert.equal(Number(failedJob.attempts), 1);
  assert.ok(failedJob.error_code);
  assert.ok(Date.parse(failedJob.available_at) > Date.parse(failedJob.updated_at));
  const unchangedImage = requireSuccess(await admin.from('dog_images')
    .select('bucket_id,storage_path').eq('id', imageId).single(),
  'Image metadata after failed copy');
  assert.equal(unchangedImage.bucket_id, 'users');
  assert.equal(unchangedImage.storage_path, sourcePath);

  requireSuccess(await owner.storage.from('users').upload(sourcePath, sourceBytes,
    { contentType: 'image/jpeg' }), 'Add missing disposable source');
  sourceUploaded = true;

  // Retry delay is part of the database contract; wait for this job's actual
  // available_at rather than modifying its schedule or claiming it manually.
  const retryDelay = Math.max(0, Date.parse(failedJob.available_at) - Date.now() + 250);
  await new Promise((resolve) => setTimeout(resolve, retryDelay));
  const completedRun = await invokeWorker();
  assert.equal(completedRun.claimed, 1);
  assert.equal(completedRun.completed, 1);
  assert.equal(completedRun.failed, 0);

  const completedJob = jobState();
  assert.equal(completedJob.state, 'COMPLETED');
  assert.equal(Number(completedJob.attempts), 2);
  assert.equal(completedJob.checksum, checksum);
  assert.equal(Number(completedJob.expected_size), sourceBytes.byteLength);
  const copiedImage = requireSuccess(await admin.from('dog_images')
    .select('bucket_id,storage_path').eq('id', imageId).single(),
  'Image metadata after retry');
  assert.equal(copiedImage.bucket_id, 'dogs');
  assert.equal(copiedImage.storage_path, destinationPath);
  const source = requireSuccess(await admin.storage.from('users').download(sourcePath),
    'Retained legacy source');
  const destination = requireSuccess(await admin.storage.from('dogs').download(destinationPath),
    'Verified destination');
  assert.equal(createHash('sha256').update(Buffer.from(await source.arrayBuffer())).digest('hex'), checksum);
  assert.equal(createHash('sha256').update(Buffer.from(await destination.arrayBuffer())).digest('hex'), checksum);
  const primary = requireSuccess(await admin.from('dogs').select('primary_image_id')
    .eq('id', dogId).single(), 'Primary image after retry');
  assert.equal(primary.primary_image_id, imageId);

  savePrivate('worker-copy-retry-result.json', {
    stagingRef: STAGING_REF,
    failed: { state: failedJob.state, attempts: failedJob.attempts },
    completed: { state: completedJob.state, attempts: completedJob.attempts },
    checksumMatched: true,
  });
} finally {
  // Cleanup is restricted to the recorded fixture IDs and paths. Keep the
  // private fixture file for targeted follow-up if any cleanup step fails.
  if (metadataCreated) {
    requireSuccess(await admin.storage.from('dogs').remove([destinationPath]),
      'Disposable destination cleanup');
  }
  if (sourceUploaded) {
    requireSuccess(await admin.storage.from('users').remove([sourcePath]),
      'Disposable source cleanup');
  }
  if (metadataCreated) {
    queryStaging(`BEGIN;
      DELETE FROM private.storage_jobs WHERE id = '${jobId}';
      UPDATE public.dogs SET primary_image_id = NULL WHERE id = '${dogId}';
      DELETE FROM public.dog_images WHERE id = '${imageId}';
      COMMIT;`);
  }
  if (dogId) {
    requireSuccess(await admin.from('dogs').delete().eq('id', dogId),
      'Disposable dog cleanup');
  }
}

const after = queryStaging(`BEGIN READ ONLY;
  SELECT
    (SELECT count(*) FROM private.storage_jobs WHERE id = '${jobId}') AS fixture_jobs,
    (SELECT count(*) FROM public.dog_images WHERE id = '${imageId}') AS fixture_images,
    (SELECT count(*) FROM public.dogs WHERE id = '${dogId}') AS fixture_dogs,
    (SELECT count(*) FROM storage.objects WHERE bucket_id = 'users'
      AND name = '${sourcePath}') AS source_objects,
    (SELECT count(*) FROM storage.objects WHERE bucket_id = 'dogs'
      AND name = '${destinationPath}') AS destination_objects,
    (SELECT count(*) FROM private.storage_jobs WHERE state <> 'COMPLETED') AS unfinished_jobs;
  COMMIT;`)[0];
assert.equal(Number(after.fixture_jobs), 0);
assert.equal(Number(after.fixture_images), 0);
assert.equal(Number(after.fixture_dogs), 0);
assert.equal(Number(after.source_objects), 0);
assert.equal(Number(after.destination_objects), 0);
assert.equal(Number(after.unfinished_jobs), 0);
console.log(JSON.stringify({
  staging: true,
  failedCopyQueuedForRetry: true,
  secondAttemptCompleted: true,
  retainedSourceAndCopiedBytesMatched: true,
  disposableDataRemoved: true,
}));
