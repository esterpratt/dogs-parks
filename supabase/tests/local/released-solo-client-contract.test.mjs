import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';

const apiUrl = process.env.SUPABASE_LOCAL_URL;
const anonKey = process.env.SUPABASE_LOCAL_ANON_KEY;
const serviceRoleKey = process.env.SUPABASE_LOCAL_SERVICE_ROLE_KEY;

assert.ok(apiUrl, 'SUPABASE_LOCAL_URL is required');
assert.ok(anonKey, 'SUPABASE_LOCAL_ANON_KEY is required');
assert.ok(serviceRoleKey, 'SUPABASE_LOCAL_SERVICE_ROLE_KEY is required');
assert.match(apiUrl, /^http:\/\/(127\.0\.0\.1|localhost):/u);

const authOptions = {
  autoRefreshToken: false,
  detectSessionInUrl: false,
  persistSession: false,
};
const anonymousClient = createClient(apiUrl, anonKey, { auth: authOptions });
const serviceClient = createClient(apiUrl, serviceRoleKey, { auth: authOptions });
const assertNoError = (error, operation) => {
  assert.equal(error, null, `${operation}: ${error?.message ?? 'unknown error'}`);
};

// Reconstruct the released solo client's direct table and users-bucket calls.
// This contract runs only after the full ownership schema has been applied.
test('released solo client calls remain usable until the photo cutover', async (suite) => {
  const { data: signup, error: signupError } = await anonymousClient.auth.signUp({
    email: `released-solo-${crypto.randomUUID()}@example.test`,
    password: 'Released-solo-local-password-2026!',
  });
  assertNoError(signupError, 'create local owner');
  const ownerId = signup.user.id;
  const ownerClient = createClient(apiUrl, anonKey, {
    auth: authOptions,
    global: { headers: { Authorization: `Bearer ${signup.session.access_token}` } },
  });
  const imageBytes = new TextEncoder().encode('released solo dog photo');
  let dogId;
  const uploadedPaths = [];

  try {
    const { error: profileError } = await serviceClient.from('users').insert({
      id: ownerId,
      name: 'Released solo test owner',
      private: false,
    });
    assertNoError(profileError, 'create local profile');

    await suite.test('creates, reads and edits a solo dog using direct table calls', async () => {
      const { data: dog, error: createError } = await ownerClient.from('dogs')
        .insert({ birthday: '2020-01-01', name: 'Released solo test dog', owner: ownerId })
        .select('id').single();
      assertNoError(createError, 'legacy dog create');
      dogId = dog.id;

      const { data: dogs, error: listError } = await ownerClient.from('dogs')
        .select('*').eq('owner', ownerId).is('deleted_at', null);
      assertNoError(listError, 'legacy dog list');
      assert.ok(dogs.some((candidate) => candidate.id === dogId));

      const { error: editError } = await ownerClient.from('dogs')
        .update({ description: 'Edited by the released solo client' }).eq('id', dogId);
      assertNoError(editError, 'legacy dog edit');
      const { data: editedDog, error: readError } = await ownerClient.from('dogs')
        .select('description').eq('id', dogId).single();
      assertNoError(readError, 'read edited dog');
      assert.equal(editedDog.description, 'Edited by the released solo client');
    });

    await suite.test('uploads, lists, moves and deletes using the old photo paths', async () => {
      const primaryPath = `${ownerId}/dogs/${dogId}/primary/primary-old.jpg`;
      const galleryPath = `${ownerId}/dogs/${dogId}/other/gallery.jpg`;
      const movedPath = `${ownerId}/dogs/${dogId}/other/old.jpg`;
      for (const path of [primaryPath, galleryPath]) {
        const { error } = await ownerClient.storage.from('users').upload(path, imageBytes, {
          contentType: 'image/jpeg',
        });
        assertNoError(error, `legacy upload ${path}`);
        uploadedPaths.push(path);
      }
      const { data: primary, error: listError } = await ownerClient.storage
        .from('users').list(`${ownerId}/dogs/${dogId}/primary`);
      assertNoError(listError, 'legacy primary photo list');
      assert.ok(primary.some((image) => image.name === 'primary-old.jpg'));

      const { error: moveError } = await ownerClient.storage.from('users')
        .move(primaryPath, movedPath);
      assertNoError(moveError, 'legacy main photo move');
      uploadedPaths.push(movedPath);
      const { error: deleteError } = await ownerClient.storage.from('users')
        .remove([galleryPath]);
      assertNoError(deleteError, 'legacy photo delete');

      // A late old-client write has no dog_images row until reconciliation.
      const { data: metadata, error: metadataError } = await serviceClient
        .from('dog_images').select('id').eq('dog_id', dogId);
      assertNoError(metadataError, 'late photo metadata read');
      assert.equal(metadata.length, 0);
    });

    await suite.test('deletes its solo dog through the released RPC', async () => {
      const { error } = await ownerClient.rpc('delete_dog', { dog_id: dogId });
      assertNoError(error, 'legacy solo dog delete');
      const { data: dog, error: readError } = await serviceClient.from('dogs')
        .select('deleted_at').eq('id', dogId).single();
      assertNoError(readError, 'read deleted dog');
      assert.ok(dog.deleted_at);
    });
  } finally {
    if (uploadedPaths.length > 0) {
      await serviceClient.storage.from('users').remove(uploadedPaths);
    }
    if (dogId) {
      await serviceClient.from('dogs').delete().eq('id', dogId);
    }
    await serviceClient.auth.admin.deleteUser(ownerId);
  }
});
