import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  STAGING_REF,
  assertStaging,
  queryStaging,
  requireSuccess,
  savePrivate,
  stagingClient,
  stagingKeys,
} from './runtime.mjs';

// Exercise the released e91160c request body against the upgraded staging
// handler using only a newly created, marked account and disposable media.
assertStaging();
const before = queryStaging(`BEGIN READ ONLY;
  SELECT
    (SELECT writes_enabled FROM private.legacy_dog_photo_write_control WHERE singleton) AS legacy_writes,
    (SELECT count(*) FROM private.storage_jobs WHERE state <> 'COMPLETED') AS unfinished_jobs,
    (SELECT count(*) FROM auth.users WHERE raw_app_meta_data->>'staging_fixture' = 'disposable-legacy-delete') AS prior_fixture;
  COMMIT;`)[0];
assert.equal(before.legacy_writes, true, 'Legacy photo writes must be enabled');
assert.equal(Number(before.unfinished_jobs), 0, 'Existing Storage jobs need separate review');
assert.equal(Number(before.prior_fixture), 0, 'A prior disposable account needs cleanup');

const { anon, service, workerService } = stagingKeys();
const admin = stagingClient(service);
const client = stagingClient(anon);
const email = `legacy-delete-${randomUUID()}@example.test`;
const password = randomBytes(24).toString('base64url');
let accountId;
let dogId;
let photoPath;
let deletionCompleted = false;

try {
  const created = requireSuccess(await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { staging_fixture: 'disposable-legacy-delete' },
  }), 'Create disposable legacy deletion account');
  accountId = created.user.id;
  savePrivate('legacy-account-deletion-fixture.json', {
    stagingRef: STAGING_REF,
    accountId,
    email,
  });

  const login = requireSuccess(await client.auth.signInWithPassword({
    email,
    password,
  }), 'Legacy account login');
  assert.equal(login.user.id, accountId);

  const dog = requireSuccess(await client.from('dogs').insert({
    owner: accountId,
    name: 'Disposable legacy erasure dog',
    birthday: '2020-01-01',
  }).select('id').single(), 'Legacy solo dog creation');
  dogId = dog.id;
  photoPath = `${accountId}/dogs/${dogId}/primary/legacy-delete.jpg`;
  savePrivate('legacy-account-deletion-fixture.json', {
    stagingRef: STAGING_REF,
    accountId,
    dogId,
    photoPath,
  });
  requireSuccess(await client.storage.from('users').upload(
    photoPath,
    new TextEncoder().encode('disposable legacy account photo'),
    { contentType: 'image/jpeg' },
  ), 'Legacy photo upload');

  // The published client sends only { id } when it selects its legacy path.
  const result = requireSuccess(await client.functions.invoke('delete-user', {
    body: { id: accountId },
  }), 'Published legacy account-deletion request');
  assert.equal(result.outcome, 'DELETED');
  deletionCompleted = true;

  const removedUser = await admin.auth.admin.getUserById(accountId);
  assert.ok(removedUser.error, 'Auth account should be gone');
  const remainingSource = await admin.storage.from('users').download(photoPath);
  assert.ok(remainingSource.error, 'Deleted account legacy photo should be removed');

  // The account transition queues dog-asset cleanup; invoke the real staging
  // worker once and verify this run leaves no failed or pending job.
  const workerResponse = await fetch(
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
  assert.equal(workerResponse.status, 200, 'Staging worker response');
  const workerResult = await workerResponse.json();
  assert.equal(workerResult.failed, 0, 'Worker reported a failed job');
  assert.ok(workerResult.completed >= 1, 'Expected disposable dog cleanup');

  const remaining = queryStaging(`BEGIN READ ONLY;
    SELECT
      (SELECT count(*) FROM private.storage_jobs WHERE state <> 'COMPLETED') AS unfinished_jobs,
      (SELECT count(*) FROM public.dogs WHERE id = '${dogId}') AS dog_rows,
      (SELECT count(*) FROM public.users WHERE id = '${accountId}') AS profile_rows;
    COMMIT;`)[0];
  assert.equal(Number(remaining.unfinished_jobs), 0);
  assert.equal(Number(remaining.dog_rows), 0);
  assert.equal(Number(remaining.profile_rows), 0);
  savePrivate('legacy-account-deletion-result.json', {
    stagingRef: STAGING_REF,
    requestBody: 'published-id-only',
    outcome: result.outcome,
    worker: workerResult,
    remaining,
  });
  console.log(JSON.stringify({
    staging: true,
    legacyRequest: 'passed',
    authAndPhotoCleanup: 'passed',
    workerDogCleanup: 'passed',
  }));
} finally {
  // Only the IDs created above can be cleaned here. Keep the private fixture
  // record if an unexpected failure needs a deliberate staging follow-up.
  if (!deletionCompleted && accountId) {
    if (photoPath) {
      await admin.storage.from('users').remove([photoPath]);
    }
    if (dogId) {
      await admin.from('dogs').delete().eq('id', dogId);
    }
    await admin.auth.admin.deleteUser(accountId);
  }
}
