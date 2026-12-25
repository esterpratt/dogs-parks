import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  STAGING_REF, assertStaging, queryStaging, requireSuccess,
  savePrivate, stagingClient, stagingKeys,
} from './runtime.mjs';

// Exercise the newly applied maintenance gate using only fresh disposable
// staging identities, paths and rows. Always reopen before fixture cleanup.
assertStaging();
const initial = queryStaging(`BEGIN READ ONLY;
  SELECT writes_paused FROM private.dog_migration_write_control WHERE singleton;
  COMMIT;`)[0];
assert.equal(initial.writes_paused, true, 'Expected the newly installed pause');
const { anon, service } = stagingKeys();
const admin = stagingClient(service);
const accounts = [];
const objects = [];
let dogId;
const compatibility = { p_client_platform: 'WEB', p_client_build: 1 };
const bytes = new TextEncoder().encode('disposable staging maintenance photo');
const results = [];

const setPause = async (paused) => {
  assert.equal(requireSuccess(await admin.rpc('set_dog_migration_writes_paused', {
    p_paused: paused,
  }), 'Set staging maintenance gate'), paused);
};
const createAccount = async () => {
  const email = `write-control-${randomUUID()}@example.test`;
  const password = randomBytes(24).toString('base64url');
  const { user } = requireSuccess(await admin.auth.admin.createUser({
    email, password, email_confirm: true,
    app_metadata: { staging_fixture: 'disposable-write-control' },
  }), 'Create disposable maintenance account');
  accounts.push(user.id);
  const client = stagingClient(anon);
  const login = requireSuccess(await client.auth.signInWithPassword({ email, password }), 'Sign in');
  assert.equal(login.user.id, user.id);
  return { id: user.id, client, token: login.session.access_token };
};
const expectPaused = async (label, operation) => {
  const { error } = await operation;
  assert.match(error?.message ?? '', /dog_migration_writes_paused/u, label);
  results.push(label);
};
const reserve = async (client) => requireSuccess(await client.rpc('api_reserve_dog_image', {
  p_dog_id: dogId, p_extension: 'jpg',
}), 'Reserve staging photo')[0];

try {
  // Verify that a normal client cannot write before reopening to seed fixtures.
  const owner = await createAccount();
  const dogless = await createAccount();
  const profile = { owner: owner.id, name: 'Disposable maintenance gate', birthday: '2020-01-01' };
  await expectPaused('initial legacy create', owner.client.from('dogs').insert(profile));
  await setPause(false);
  const dog = requireSuccess(await owner.client.from('dogs').insert(profile)
    .select('id').single(), 'Create disposable dog');
  dogId = dog.id;
  requireSuccess(await admin.from('friendships').insert({
    requester_id: owner.id, requestee_id: dogless.id, status: 'APPROVED',
  }), 'Create disposable friendship');
  const legacyPath = `${owner.id}/dogs/${dogId}/primary/source.jpg`;
  objects.push({ bucket: 'users', path: legacyPath });
  requireSuccess(await owner.client.storage.from('users').upload(
    legacyPath, bytes, { contentType: 'image/jpeg' },
  ), 'Upload legacy source');
  const active = await reserve(owner.client);
  const pendingUpload = await reserve(owner.client);
  const pendingFinalize = await reserve(owner.client);
  for (const reservation of [active, pendingFinalize]) {
    objects.push({ bucket: 'dogs', path: reservation.storage_path });
    requireSuccess(await owner.client.storage.from('dogs').upload(
      reservation.storage_path, bytes, { contentType: 'image/jpeg' },
    ), 'Upload reserved private photo');
  }
  requireSuccess(await owner.client.rpc('api_finalize_dog_image', {
    p_image_id: active.id,
  }), 'Finalize main photo');
  savePrivate('write-control-fixture.json', { stagingRef: STAGING_REF, accounts, dogId, objects });

  await setPause(true);
  await expectPaused('legacy edit', owner.client.from('dogs').update({ name: 'Denied' }).eq('id', dogId));
  await expectPaused('legacy delete', owner.client.rpc('delete_dog', { dog_id: dogId }));
  await expectPaused('new create', owner.client.rpc('api_create_dog', { p_dog: profile }));
  await expectPaused('new edit', owner.client.rpc('api_update_dog', {
    ...compatibility, p_dog_id: dogId, p_changes: { name: 'Denied' },
  }));
  await expectPaused('legacy photo upload', owner.client.storage.from('users').upload(
    `${owner.id}/dogs/${dogId}/other/denied.jpg`, bytes, { contentType: 'image/jpeg' },
  ));
  await expectPaused('legacy photo move', owner.client.storage.from('users').move(
    legacyPath, `${owner.id}/dogs/${dogId}/other/source.jpg`,
  ));
  await expectPaused('legacy photo remove', owner.client.storage.from('users').remove([legacyPath]));
  await expectPaused('reserve private photo', owner.client.rpc('api_reserve_dog_image', {
    p_dog_id: dogId, p_extension: 'jpg',
  }));
  await expectPaused('upload private photo', owner.client.storage.from('dogs').upload(
    pendingUpload.storage_path, bytes, { contentType: 'image/jpeg' },
  ));
  await expectPaused('finalize private photo', owner.client.rpc('api_finalize_dog_image', {
    p_image_id: pendingFinalize.id,
  }));
  await expectPaused('select main photo', owner.client.rpc('api_set_primary_dog_image', {
    p_image_id: active.id,
  }));
  await expectPaused('delete private photo', owner.client.rpc('api_delete_dog_image', {
    p_image_id: active.id,
  }));
  const retiredInvite = await owner.client.rpc('create_dog_invite', {
    p_dog_id: dogId, p_invitee_user_id: dogless.id, p_role_offered: 'CO_OWNER',
  });
  // The final ownership actions migration retires the legacy invitation RPC.
  assert.equal(retiredInvite.error?.code, 'PGRST202');
  await expectPaused('new invite', owner.client.rpc('api_create_dog_invite', {
    ...compatibility, p_dog_id: dogId, p_invitee_user_id: dogless.id,
    p_idempotency_key: randomUUID(),
  }));
  assert.ok((await owner.client.rpc('set_dog_migration_writes_paused', { p_paused: false })).error);
  for (const account of [owner, dogless]) {
    const response = await fetch(`https://${STAGING_REF}.supabase.co/functions/v1/delete-user`, {
      method: 'POST',
      headers: {
        apikey: anon, Authorization: `Bearer ${account.token}`, 'Content-Type': 'application/json',
      },
      body: JSON.stringify({ id: account.id }),
    });
    assert.equal(response.status, 409, 'Account deletion during pause');
    requireSuccess(await admin.auth.admin.getUserById(account.id), 'Preserve Auth account');
  }
  requireSuccess(await owner.client.from('dogs').select('id').eq('id', dogId).single(), 'Dog read');
  requireSuccess(await owner.client.storage.from('users').download(legacyPath), 'Legacy photo read');
  requireSuccess(await owner.client.storage.from('dogs').download(active.storage_path), 'Private photo read');
  await setPause(false);
  requireSuccess(await owner.client.from('dogs').update({ name: 'Reopened' }).eq('id', dogId), 'Reopened write');
  savePrivate('write-control-result.json', { stagingRef: STAGING_REF, results, accountDeletionBlocked: 2, reopened: true });
  console.log(JSON.stringify({ pausedOperations: results.length, accountDeletionBlocked: 2, reopened: true }));
} finally {
  await setPause(false);
  for (const { bucket, path } of objects) {
    requireSuccess(await admin.storage.from(bucket).remove([path]), 'Remove disposable photo');
  }
  if (dogId) {
    requireSuccess(await admin.from('dogs').delete().eq('id', dogId), 'Remove disposable dog');
  }
  for (const accountId of accounts) {
    requireSuccess(await admin.auth.admin.deleteUser(accountId), 'Remove disposable account');
  }
}
