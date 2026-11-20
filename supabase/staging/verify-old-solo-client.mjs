import assert from 'node:assert/strict';
import {
  STAGING_REF,
  assertStaging,
  readPrivate,
  requireSuccess,
  stagingClient,
  stagingKeys,
} from './runtime.mjs';

// Reconstruct the released client's direct solo-dog and users-bucket calls
// using only a verified synthetic account and a disposable staging dog.
assertStaging();
const fixture = readPrivate('synthetic-fixtures.json');
assert.equal(fixture.stagingRef, STAGING_REF);
const account = fixture.accounts.primary;
const { anon, service } = stagingKeys();
const owner = stagingClient(anon);
const admin = stagingClient(service);
const login = requireSuccess(
  await owner.auth.signInWithPassword({ email: account.email, password: account.password }),
  'Synthetic compatibility login',
);
assert.equal(login.user.id, account.id);
assert.equal(login.user.app_metadata.staging_fixture, 'synthetic');

let dogId;
const paths = [];
const bytes = new TextEncoder().encode('staging released-client compatibility photo');
try {
  const profile = requireSuccess(
    await owner.from('users').select('*').eq('id', account.id).single(),
    'Released client profile read',
  );
  assert.equal(profile.id, account.id);
  requireSuccess(
    await owner.from('friendships').select('*')
      .or(`requester_id.eq.${account.id},requestee_id.eq.${account.id}`),
    'Released client friendship read',
  );
  requireSuccess(
    await owner.from('parks').select('id').limit(1),
    'Released client parks read',
  );
  requireSuccess(
    await owner.rpc('get_unseen_notifications', { p_user_id: account.id }),
    'Released client notification read',
  );
  requireSuccess(
    await owner.rpc('count_unseen_notifications'),
    'Released client notification count',
  );

  const dog = requireSuccess(
    await owner.from('dogs')
      .insert({ owner: account.id, name: 'Released solo compatibility fixture', birthday: '2020-01-01' })
      .select('id').single(),
    'Released client dog creation',
  );
  dogId = dog.id;
  requireSuccess(
    await owner.from('dogs').update({ description: 'Legacy client edit' }).eq('id', dogId),
    'Released client dog edit',
  );
  const dogList = requireSuccess(
    await owner.from('dogs').select('id,description').eq('owner', account.id).is('deleted_at', null),
    'Released client pack read',
  );
  assert.ok(dogList.some((candidate) => candidate.id === dogId && candidate.description === 'Legacy client edit'));

  const primaryPath = `${account.id}/dogs/${dogId}/primary/primary-compat.jpg`;
  const galleryPath = `${account.id}/dogs/${dogId}/other/gallery-compat.jpg`;
  const movedPath = `${account.id}/dogs/${dogId}/other/compat.jpg`;
  for (const path of [primaryPath, galleryPath]) {
    requireSuccess(
      await owner.storage.from('users').upload(path, bytes, { contentType: 'image/jpeg' }),
      'Released client photo upload',
    );
    paths.push(path);
  }
  const primary = requireSuccess(
    await owner.storage.from('users').list(`${account.id}/dogs/${dogId}/primary`),
    'Released client photo list',
  );
  assert.ok(primary.some((image) => image.name === 'primary-compat.jpg'));
  requireSuccess(
    await owner.storage.from('users').move(primaryPath, movedPath),
    'Released client photo move',
  );
  paths.push(movedPath);
  requireSuccess(
    await owner.storage.from('users').remove([galleryPath]),
    'Released client photo delete',
  );
  const metadata = requireSuccess(
    await admin.from('dog_images').select('id').eq('dog_id', dogId),
    'Late legacy photo metadata check',
  );
  assert.equal(metadata.length, 0, 'Late old-client photo writes need reconciliation');
  console.log(JSON.stringify({
    project: STAGING_REF,
    syntheticAccount: true,
    profileFriendsParksNotifications: 'passed',
    soloDogCalls: 'passed',
    legacyPhotoCalls: 'passed',
    latePhotoMetadata: 'absent until reconciliation',
  }));
} finally {
  if (paths.length > 0) {
    requireSuccess(await admin.storage.from('users').remove(paths), 'Disposable photo cleanup');
  }
  if (dogId) {
    requireSuccess(await admin.from('dogs').delete().eq('id', dogId), 'Disposable dog cleanup');
  }
}
