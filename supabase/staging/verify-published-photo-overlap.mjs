import assert from 'node:assert/strict';
import {
  STAGING_REF,
  assertStaging,
  queryStaging,
  readPrivate,
  requireSuccess,
  stagingClient,
  stagingKeys,
} from './runtime.mjs';

// Reconstruct e91160c's table-presence image API beside an older client's
// direct users-bucket writes. A disposable dog prevents baseline mutations.
assertStaging();
const flags = queryStaging(`BEGIN READ ONLY;
  SELECT platform, enabled, minimum_build FROM public.app_feature_compatibility
  WHERE platform IN ('IOS', 'ANDROID') ORDER BY platform;
  COMMIT;`);
assert.equal(flags.length, 2);
assert.ok(flags.every((row) => row.enabled === false));
const control = queryStaging(`BEGIN READ ONLY;
  SELECT writes_enabled FROM private.legacy_dog_photo_write_control WHERE singleton;
  COMMIT;`)[0];
assert.equal(control.writes_enabled, true);

const fixtures = readPrivate('synthetic-fixtures.json');
assert.equal(fixtures.stagingRef, STAGING_REF);
const account = fixtures.accounts.primary;
const { anon, service } = stagingKeys();
const owner = stagingClient(anon);
const admin = stagingClient(service);
const login = requireSuccess(await owner.auth.signInWithPassword({
  email: account.email,
  password: account.password,
}), 'Synthetic owner login');
assert.equal(login.user.id, account.id);
assert.equal(login.user.app_metadata.staging_fixture, 'synthetic');

let dogId;
let privatePath;
const legacyPaths = [];
const additionalPrivatePaths = [];
let cutoverRehearsed = false;
const testCutover = process.argv.includes('--after-cutoff');
const setLegacyWrites = async (enabled) => {
  assert.equal(requireSuccess(await admin.rpc('set_legacy_dog_photo_writes_enabled', {
    p_enabled: enabled,
  }), 'Change staging legacy photo gate'), enabled);
};
try {
  const dog = requireSuccess(await owner.from('dogs').insert({
    owner: account.id,
    name: 'Disposable published-photo overlap',
    birthday: '2020-01-01',
  }).select('id').single(), 'Disposable solo dog');
  dogId = dog.id;

  const firstOldPath = `${account.id}/dogs/${dogId}/primary/old.jpg`;
  requireSuccess(await owner.storage.from('users').upload(
    firstOldPath, new TextEncoder().encode('old direct primary'),
    { contentType: 'image/jpeg' },
  ), 'Older direct photo upload');
  legacyPaths.push(firstOldPath);

  // e91160c selects this branch solely because app_feature_compatibility exists.
  requireSuccess(await owner.from('app_feature_compatibility')
    .select('feature').limit(1), 'Published table-presence probe');
  const reserved = requireSuccess(await owner.rpc('api_reserve_dog_image', {
    p_dog_id: dogId,
    p_extension: 'jpg',
  }), 'Published photo reservation')[0];
  assert.equal(reserved.bucket_id, 'dogs');
  privatePath = reserved.storage_path;
  requireSuccess(await owner.storage.from('dogs').upload(
    privatePath, new TextEncoder().encode('published private photo'),
    { contentType: 'image/jpg' },
  ), 'Published private photo upload');
  requireSuccess(await owner.rpc('api_finalize_dog_image', {
    p_image_id: reserved.id,
  }), 'Published photo finalize');
  requireSuccess(await owner.rpc('api_set_primary_dog_image', {
    p_image_id: reserved.id,
  }), 'Published main-photo change');

  const laterOldPath = `${account.id}/dogs/${dogId}/other/later-old.jpg`;
  requireSuccess(await owner.storage.from('users').upload(
    laterOldPath, new TextEncoder().encode('late old direct photo'),
    { contentType: 'image/jpeg' },
  ), 'Later old-client photo upload');
  legacyPaths.push(laterOldPath);

  const metadata = requireSuccess(await owner.from('dog_images')
    .select('id,bucket_id,storage_path').eq('dog_id', dogId)
    .eq('upload_state', 'ACTIVE').is('deleted_at', null),
  'Published photo metadata read');
  assert.equal(metadata.length, 1);
  assert.equal(metadata[0].storage_path, privatePath);
  const primary = requireSuccess(await owner.from('dogs')
    .select('primary_image_id').eq('id', dogId).single(),
  'Published primary image read');
  assert.equal(primary.primary_image_id, reserved.id);
  for (const path of legacyPaths) {
    const legacyFile = requireSuccess(await owner.storage.from('users').download(path),
      'Retained old photo read');
    assert.ok((await legacyFile.arrayBuffer()).byteLength > 0);
  }

  if (testCutover) {
    // Rehearse the advanced update boundary without running the global
    // reconciliation against staging's retained personal baseline.
    await setLegacyWrites(false);
    const deniedPath = `${account.id}/dogs/${dogId}/other/denied-after-cutoff.jpg`;
    legacyPaths.push(deniedPath);
    assert.match((await owner.storage.from('users').upload(
      deniedPath, new TextEncoder().encode('denied legacy edit'),
      { contentType: 'image/jpeg' },
    )).error?.message ?? '', /legacy_dog_photo_writes_paused/u);
    assert.match((await owner.storage.from('users').remove([firstOldPath]))
      .error?.message ?? '', /legacy_dog_photo_writes_paused/u);
    requireSuccess(await owner.storage.from('users').download(firstOldPath),
      'Existing legacy photo remains readable');

    for (const [platform, oldBuild, newBuild] of [['IOS', 14, 15], ['ANDROID', 12, 13]]) {
      requireSuccess(await admin.from('app_feature_compatibility')
        .update({ enabled: true, minimum_build: newBuild })
        .eq('feature', 'SHARED_DOG_OWNERSHIP').eq('platform', platform),
      'Enable candidate build for the review rehearsal');
      for (const [build, expected] of [[oldBuild, false], [newBuild, true]]) {
        const capabilities = requireSuccess(await owner.rpc('api_get_dog_ownership_capabilities', {
          p_client_platform: platform, p_client_build: build, p_dog_id: dogId,
        }), 'Read native capability at the update boundary');
        assert.equal(capabilities.enabled, expected);
      }

      // Published security builds use this same private-photo RPC sequence
      // even below the feature minimum. New builds use it once enabled.
      const next = requireSuccess(await owner.rpc('api_reserve_dog_image', {
        p_dog_id: dogId, p_extension: 'jpg',
      }), 'Reserve after cutoff')[0];
      additionalPrivatePaths.push(next.storage_path);
      requireSuccess(await owner.storage.from('dogs').upload(
        next.storage_path, new TextEncoder().encode(`published ${platform} photo`),
        { contentType: 'image/jpeg' },
      ), 'Upload after cutoff');
      requireSuccess(await owner.rpc('api_finalize_dog_image', {
        p_image_id: next.id,
      }), 'Finalize after cutoff');
      requireSuccess(await owner.rpc('api_set_primary_dog_image', {
        p_image_id: next.id,
      }), 'Select main after cutoff');
      requireSuccess(await owner.rpc('api_delete_dog_image', {
        p_image_id: next.id,
      }), 'Delete main after cutoff');
      const fallback = requireSuccess(await owner.from('dogs')
        .select('primary_image_id').eq('id', dogId).single(), 'Read fallback main photo');
      assert.equal(fallback.primary_image_id, reserved.id);
    }
    cutoverRehearsed = true;
  }
} finally {
  if (testCutover) {
    await setLegacyWrites(true);
    for (const flag of flags) {
      requireSuccess(await admin.from('app_feature_compatibility')
        .update({ enabled: flag.enabled, minimum_build: flag.minimum_build })
        .eq('feature', 'SHARED_DOG_OWNERSHIP').eq('platform', flag.platform),
      'Restore original staging native flag');
    }
  }
  if (legacyPaths.length > 0) {
    requireSuccess(await admin.storage.from('users').remove(legacyPaths),
      'Disposable legacy photo cleanup');
  }
  if (privatePath) {
    requireSuccess(await admin.storage.from('dogs').remove([privatePath, ...additionalPrivatePaths]),
      'Disposable private photo cleanup');
  }
  if (dogId) {
    requireSuccess(await admin.from('dogs').delete().eq('id', dogId),
      'Disposable dog cleanup');
  }
}

// A passing result includes disposal of every object and row used above.
const remainingDog = requireSuccess(await admin.from('dogs').select('id')
  .eq('id', dogId), 'Disposable dog read-back');
assert.equal(remainingDog.length, 0);
for (const path of legacyPaths) {
  assert.ok((await admin.storage.from('users').download(path)).error);
}
assert.ok((await admin.storage.from('dogs').download(privatePath)).error);
console.log(JSON.stringify({
  staging: true,
  publishedTablePresenceUsesPrivatePhotoApi: true,
  olderDirectPhotosReadable: 2,
  olderDirectPhotosInNewMetadata: 0,
  privatePhotoInNewMetadata: 1,
  cutoverRehearsed,
  disposableDataRemoved: true,
}));
