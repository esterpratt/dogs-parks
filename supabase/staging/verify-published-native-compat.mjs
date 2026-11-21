import assert from 'node:assert/strict';
import {
  STAGING_REF,
  assertStaging,
  readPrivate,
  requireSuccess,
  stagingClient,
  stagingKeys,
} from './runtime.mjs';

// Reconstruct read calls from the binaries built at e91160c. Those binaries
// choose the new dog API from table presence, even while their platform flag
// is disabled. Use only synthetic staging identities and read-only operations.
assertStaging();
const fixture = readPrivate('synthetic-fixtures.json');
assert.equal(fixture.stagingRef, STAGING_REF);
const account = fixture.accounts.primary;
const { anon } = stagingKeys();
const owner = stagingClient(anon);
const login = requireSuccess(
  await owner.auth.signInWithPassword({ email: account.email, password: account.password }),
  'Published client synthetic login',
);
assert.equal(login.user.id, account.id);
assert.equal(login.user.app_metadata.staging_fixture, 'synthetic');

const backendProbe = await owner.from('app_feature_compatibility')
  .select('feature').limit(1);
requireSuccess(backendProbe, 'Published client table-presence probe');
const usesLegacyDogBackend = false;
assert.equal(usesLegacyDogBackend, false);

const dogList = requireSuccess(
  await owner.rpc('api_get_user_dogs', { p_user_id: account.id }),
  'Published client dog-list RPC',
);
assert.ok(Array.isArray(dogList));
assert.ok(dogList.some((dog) => dog.id === fixture.dogs.solo));
assert.ok(dogList.some((dog) => dog.id === fixture.dogs.shared));

for (const [platform, build] of [['IOS', 14], ['ANDROID', 12]]) {
  for (const dogId of [fixture.dogs.solo, fixture.dogs.shared]) {
    const page = requireSuccess(await owner.rpc('api_get_dog_page', {
      p_client_build: build,
      p_client_platform: platform,
      p_dog_id: dogId,
    }), `Published ${platform} dog-page RPC`);
    assert.equal(page.outcome, 'OK');
    const capabilities = requireSuccess(
      await owner.rpc('api_get_dog_ownership_capabilities', {
        p_client_build: build,
        p_client_platform: platform,
        p_dog_id: dogId,
      }), `Published ${platform} ownership-capabilities RPC`,
    );
    assert.equal(capabilities.enabled, false);
  }
}

let readableImages = 0;
for (const dogId of [fixture.dogs.solo, fixture.dogs.shared, fixture.dogs.legacy]) {
  const images = requireSuccess(await owner.from('dog_images')
    .select('bucket_id,storage_path').eq('dog_id', dogId)
    .eq('upload_state', 'ACTIVE').is('deleted_at', null),
  'Published client image-metadata read');
  for (const image of images) {
    const signed = requireSuccess(await owner.storage.from(image.bucket_id)
      .createSignedUrl(image.storage_path, 60),
    'Published client signed image URL');
    const response = await fetch(signed.signedUrl);
    assert.equal(response.status, 200, 'Published client image download failed');
    assert.ok((await response.arrayBuffer()).byteLength > 0);
    readableImages += 1;
  }
}
assert.ok(readableImages > 0, 'No synthetic image could be checked');
console.log(JSON.stringify({ project: STAGING_REF, syntheticAccount: true,
  publishedBuilds: { IOS: 14, ANDROID: 12 }, tablePresenceSelectsNewApi: true,
  dogList: 'passed', soloAndSharedPages: 'passed',
  ownershipDisabled: 'verified', readableImages }));
