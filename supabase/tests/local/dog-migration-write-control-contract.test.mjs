import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';

const apiUrl = process.env.SUPABASE_LOCAL_URL;
const anonKey = process.env.SUPABASE_LOCAL_ANON_KEY;
const serviceRoleKey = process.env.SUPABASE_LOCAL_SERVICE_ROLE_KEY;
assert.ok(apiUrl && anonKey && serviceRoleKey);
assert.match(apiUrl, /^http:\/\/(127\.0\.0\.1|localhost):/u);

const authOptions = { autoRefreshToken: false, persistSession: false };
const admin = createClient(apiUrl, serviceRoleKey, { auth: authOptions });
const owner = createClient(apiUrl, anonKey, { auth: authOptions });

test('migration gate also blocks deletion of an account without dogs', async () => {
  const email = 'dogless-migration-gate@example.test';
  const password = 'Local-dogless-migration-gate-2026!';
  const account = await admin.auth.admin.createUser({
    email, password, email_confirm: true,
  });
  assert.equal(account.error, null);
  const accountId = account.data.user.id;

  try {
    assert.equal((await admin.from('users').insert({
      id: accountId, name: 'Dogless migration gate fixture', private: false,
    })).error, null);
    const client = createClient(apiUrl, anonKey, { auth: authOptions });
    const login = await client.auth.signInWithPassword({ email, password });
    assert.equal(login.error, null);
    const blocked = await fetch(`${apiUrl}/functions/v1/delete-user`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${login.data.session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ id: accountId }),
    });
    assert.equal(blocked.status, 409);
    // Even a direct Auth deletion must preserve the dogless account during the pause.
    assert.ok((await admin.auth.admin.deleteUser(accountId)).error);
    assert.equal((await admin.auth.admin.getUserById(accountId)).error, null);
    assert.equal((await client.from('users').select('id').eq('id', accountId).single()).error, null);
  } finally {
    assert.equal((await admin.rpc('set_dog_migration_writes_paused', { p_paused: false })).error, null);
    try {
      assert.equal((await admin.auth.admin.deleteUser(accountId)).error, null);
    } finally {
      // Restore the initial pause for the subsequent baseline contract.
      assert.equal((await admin.rpc('set_dog_migration_writes_paused', { p_paused: true })).error, null);
    }
  }
});

test('migration gate stops old dog and photo writes while preserving reads', async () => {
  let accountId;
  let dogId;
  let sourcePath;
  const bytes = new TextEncoder().encode('local migration gate photo');
  try {
    // Service-only fixture setup is allowed while the migration gate is on.
    const created = await admin.auth.admin.createUser({
      email: 'dog-migration-gate@example.test',
      password: 'Local-dog-migration-gate-2026!',
      email_confirm: true,
    });
    assert.equal(created.error, null);
    accountId = created.data.user.id;
    assert.equal((await admin.from('users').insert({
      id: accountId, name: 'Migration gate fixture', private: false,
    })).error, null);
    const dog = await admin.from('dogs').insert({
      owner: accountId, name: 'Migration gate dog', birthday: '2020-01-01',
    }).select('id').single();
    assert.equal(dog.error, null);
    dogId = dog.data.id;
    sourcePath = `${accountId}/dogs/${dogId}/primary/source.jpg`;
    assert.equal((await admin.storage.from('users').upload(sourcePath, bytes)).error, null);

    const login = await owner.auth.signInWithPassword({
      email: 'dog-migration-gate@example.test',
      password: 'Local-dog-migration-gate-2026!',
    });
    assert.equal(login.error, null);
    const { data: visibleDog, error: dogReadError } = await owner.from('dogs')
      .select('id,name').eq('id', dogId).single();
    assert.equal(dogReadError, null);
    assert.equal(visibleDog.id, dogId);
    assert.equal((await owner.storage.from('users').download(sourcePath)).error, null);

    const changedDog = await owner.from('dogs').update({ name: 'Should be paused' })
      .eq('id', dogId);
    assert.match(changedDog.error?.message ?? '', /dog_migration_writes_paused/u);
    const extraDog = await owner.from('dogs').insert({
      owner: accountId, name: 'Should not exist', birthday: '2020-01-01',
    });
    assert.match(extraDog.error?.message ?? '', /dog_migration_writes_paused/u);
    const photoWrite = await owner.storage.from('users').upload(
      `${accountId}/dogs/${dogId}/other/paused.jpg`, bytes,
    );
    assert.match(photoWrite.error?.message ?? '', /dog_migration_writes_paused/u);
    const photoRemove = await owner.storage.from('users').remove([sourcePath]);
    assert.match(photoRemove.error?.message ?? '', /dog_migration_writes_paused/u);
    assert.equal((await owner.storage.from('users').download(sourcePath)).error, null);

    const deniedSwitch = await owner.rpc('set_dog_migration_writes_paused', {
      p_paused: false,
    });
    assert.ok(deniedSwitch.error);
    const blockedAccount = await fetch(`${apiUrl}/functions/v1/delete-user`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${login.data.session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ id: accountId }),
    });
    assert.equal(blockedAccount.status, 409);
    assert.equal((await admin.auth.admin.getUserById(accountId)).error, null);
    const bypassedEdge = await admin.auth.admin.deleteUser(accountId);
    assert.ok(bypassedEdge.error, 'Auth deletion should be blocked at the profile trigger too');
    assert.equal((await admin.auth.admin.getUserById(accountId)).error, null);
    assert.ok((await admin.rpc('assert_dog_migration_writes_open')).error);

    const reopened = await admin.rpc('set_dog_migration_writes_paused', {
      p_paused: false,
    });
    assert.equal(reopened.error, null);
    assert.equal(reopened.data, false);
    const asserted = await admin.rpc('assert_dog_migration_writes_open');
    assert.equal(asserted.error, null);
    assert.equal(asserted.data, true);
    assert.equal((await owner.from('dogs').update({ name: 'Writes open' })
      .eq('id', dogId)).error, null);
  } finally {
    // The remaining local suite expects the same open baseline as before.
    const reopened = await admin.rpc('set_dog_migration_writes_paused', {
      p_paused: false,
    });
    assert.equal(reopened.error, null);
    if (sourcePath) {
      assert.equal((await admin.storage.from('users').remove([sourcePath])).error, null);
    }
    if (dogId) {
      assert.equal((await admin.from('dogs').delete().eq('id', dogId)).error, null);
    }
    if (accountId) {
      assert.equal((await admin.auth.admin.deleteUser(accountId)).error, null);
    }
  }
});
