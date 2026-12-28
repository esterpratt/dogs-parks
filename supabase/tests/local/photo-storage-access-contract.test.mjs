import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';

const apiUrl = process.env.SUPABASE_LOCAL_URL;
const anonKey = process.env.SUPABASE_LOCAL_ANON_KEY;
const serviceRoleKey = process.env.SUPABASE_LOCAL_SERVICE_ROLE_KEY;

assert.match(apiUrl ?? '', /^http:\/\/(127\.0\.0\.1|localhost):/u, 'Tests must target local Supabase');
assert.ok(anonKey, 'SUPABASE_LOCAL_ANON_KEY is required');
assert.ok(serviceRoleKey, 'SUPABASE_LOCAL_SERVICE_ROLE_KEY is required');

const auth = { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false };
const guest = createClient(apiUrl, anonKey, { auth });
const service = createClient(apiUrl, serviceRoleKey, { auth });
const original = Buffer.from('original photo');
const replacement = Buffer.from('replaced photo');
const uploadOptions = { contentType: 'image/jpeg' };

const requireData = ({ data, error }, operation) => {
  assert.equal(error, null, `${operation}: ${error?.message}`);
  return data;
};

const createUser = async (label) => {
  const client = createClient(apiUrl, anonKey, { auth });
  const { user } = requireData(await client.auth.signUp({
    email: `photo-access-${label}@example.test`,
    password: `Photo-access-${label}-password-2026!`,
  }), `create ${label}`);
  requireData(await service.from('users').insert({
    id: user.id, name: `Photo access ${label}`, private: false,
  }), `create ${label} profile`);
  return { client, id: user.id };
};

const readBytes = async (bucket, path) => {
  const file = requireData(await service.storage.from(bucket).download(path), 'read stored file');
  return Buffer.from(await file.arrayBuffer());
};

test('photo storage access contract', async (suite) => {
  const users = [];
  const files = { dogs: [], parks: [], users: [] };
  let dogId;

  try {
    const owner = await createUser('owner');
    users.push(owner);
    const other = await createUser('other');
    users.push(other);
    dogId = requireData(await service.from('dogs').insert({
      birthday: '2020-01-01', name: 'Photo access dog', owner: owner.id,
    }).select('id').single(), 'create dog').id;

    await suite.test('keeps dog photos behind sign-in while signed URLs work', async () => {
      const [reservation] = requireData(await owner.client.rpc('api_reserve_dog_image', {
        p_dog_id: dogId, p_extension: 'jpeg',
      }), 'reserve photo');
      const path = reservation.storage_path;
      files.dogs.push(path);
      requireData(await owner.client.storage.from('dogs').upload(path, original, uploadOptions), 'upload photo');
      requireData(await owner.client.rpc('api_finalize_dog_image', { p_image_id: reservation.id }), 'finalize photo');

      const { data: { publicUrl } } = guest.storage.from('dogs').getPublicUrl(path);
      assert.equal((await fetch(publicUrl)).ok, false, 'public URL must not serve a dog photo');
      const { error: metadataError } = await guest.from('dog_images').select('storage_path');
      assert.equal(metadataError?.code, '42501');

      // Another signed-in user can still view the dog page's photos.
      const [image] = requireData(await other.client.from('dog_images')
        .select('storage_path').eq('dog_id', dogId), 'read photo metadata');
      const { signedUrl } = requireData(await other.client.storage.from('dogs')
        .createSignedUrl(image.storage_path, 60), 'sign photo');
      const response = await fetch(signedUrl);
      assert.equal(response.status, 200);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), original);
    });

    await suite.test('lets users add park photos but not replace or move them', async () => {
      const path = `${dogId}/other/park.jpeg`;
      files.parks.push(path, `${dogId}/other/moved.jpeg`);
      requireData(await owner.client.storage.from('parks').upload(path, original, uploadOptions), 'add park photo');

      const bucket = other.client.storage.from('parks');
      assert.ok((await bucket.update(path, replacement, uploadOptions)).error);
      assert.ok((await bucket.upload(path, replacement, { ...uploadOptions, upsert: true })).error);
      assert.ok((await bucket.move(path, `${dogId}/other/moved.jpeg`)).error);
      assert.deepEqual(await readBytes('parks', path), original);

      const { data: { publicUrl } } = guest.storage.from('parks').getPublicUrl(path);
      assert.equal((await fetch(publicUrl)).status, 200);
    });

    await suite.test('limits user files to their owner and keeps them private', async () => {
      const path = `${owner.id}/photo.jpeg`;
      const foreignPath = `${owner.id}/foreign.jpeg`;
      const stolenPath = `${other.id}/stolen.jpeg`;
      files.users.push(path, foreignPath, stolenPath);
      requireData(await owner.client.storage.from('users').upload(path, original, uploadOptions), 'upload own file');
      requireData(await owner.client.storage.from('users').update(path, original, uploadOptions), 'update own file');

      const bucket = other.client.storage.from('users');
      assert.ok((await bucket.upload(foreignPath, replacement, uploadOptions)).error);
      assert.ok((await bucket.update(path, replacement, uploadOptions)).error);
      assert.ok((await bucket.move(path, stolenPath)).error);
      assert.deepEqual(await readBytes('users', path), original);

      assert.deepEqual(requireData(await guest.storage.from('users').list(owner.id), 'guest list'), []);
      assert.deepEqual(requireData(await bucket.list(owner.id), 'other user list'), []);
      assert.ok((await bucket.download(path)).error);
      const { data: { publicUrl } } = guest.storage.from('users').getPublicUrl(path);
      assert.equal((await fetch(publicUrl)).ok, false, 'public URL must not serve a user file');
      requireData(await owner.client.storage.from('users').download(path), 'download own file');
    });
  } finally {
    for (const [bucket, paths] of Object.entries(files)) {
      if (paths.length > 0) {
        await service.storage.from(bucket).remove(paths);
      }
    }
    if (dogId) {
      await service.from('dogs').delete().eq('id', dogId);
    }
    for (const user of users) {
      await service.auth.admin.deleteUser(user.id);
    }
  }
});
