import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';

const apiUrl = process.env.SUPABASE_LOCAL_URL;
const anonKey = process.env.SUPABASE_LOCAL_ANON_KEY;
const serviceRoleKey = process.env.SUPABASE_LOCAL_SERVICE_ROLE_KEY;

assert.ok(apiUrl && anonKey && serviceRoleKey, 'Local Supabase credentials are required');
assert.match(apiUrl, /^http:\/\/(127\.0\.0\.1|localhost):/u,
  'The pre-migration contract must run against local Supabase');

const authOptions = { autoRefreshToken: false, persistSession: false };
const admin = createClient(apiUrl, serviceRoleKey, { auth: authOptions });
const caller = createClient(apiUrl, anonKey, { auth: authOptions });

test('new delete-user rejects a legacy-schema call before deleting Auth', async () => {
  let accountId;
  let dogId;
  try {
    // The current handler must fail safely until the account-erasure RPC is
    // installed; this is the first half of the non-atomic rollout interval.
    const created = await admin.auth.admin.createUser({
      email: 'pre-migration-delete-user@example.test',
      password: 'Local-pre-migration-delete-user-2026!',
      email_confirm: true,
    });
    assert.equal(created.error, null);
    accountId = created.data.user.id;

    const profile = await admin.from('users').insert({
      id: accountId, name: 'Pre migration deletion fixture', private: false,
    });
    assert.equal(profile.error, null);
    const dog = await admin.from('dogs').insert({
      owner: accountId, name: 'Pre migration deletion dog',
      birthday: '2020-01-01',
    }).select('id').single();
    assert.equal(dog.error, null);
    dogId = dog.data.id;

    const login = await caller.auth.signInWithPassword({
      email: 'pre-migration-delete-user@example.test',
      password: 'Local-pre-migration-delete-user-2026!',
    });
    assert.equal(login.error, null);
    // The local Edge gateway can lag the Auth service after db reset. Wait for
    // this handler's method response before making the one deletion request.
    let functionReady = false;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try {
        const probe = await fetch(`${apiUrl}/functions/v1/delete-user`, {
          headers: {
            apikey: anonKey,
            Authorization: `Bearer ${login.data.session.access_token}`,
          },
        });
        if (probe.status === 405) {
          functionReady = true;
          break;
        }
      } catch {
        // The local gateway may be restarting immediately after reset.
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    assert.ok(functionReady, 'Local delete-user handler did not become ready');
    const response = await fetch(`${apiUrl}/functions/v1/delete-user`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${login.data.session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ id: accountId }),
    });
    assert.equal(response.status, 409);

    const remainingAuth = await admin.auth.admin.getUserById(accountId);
    assert.equal(remainingAuth.error, null);
    assert.equal(remainingAuth.data.user.id, accountId);
    const remainingDog = await admin.from('dogs').select('id,owner')
      .eq('id', dogId).single();
    assert.equal(remainingDog.error, null);
    assert.equal(remainingDog.data.owner, accountId);
    const remainingProfile = await admin.from('users').select('id')
      .eq('id', accountId).single();
    assert.equal(remainingProfile.error, null);
  } finally {
    if (dogId) {
      const removedDog = await admin.from('dogs').delete().eq('id', dogId);
      assert.equal(removedDog.error, null);
    }
    if (accountId) {
      const removedAccount = await admin.auth.admin.deleteUser(accountId);
      assert.equal(removedAccount.error, null);
    }
  }
});
