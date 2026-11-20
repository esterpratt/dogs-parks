import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const privateRoot = realpathSync(resolve('.private/production-readiness'));
const sessionDirectory = realpathSync(resolve(process.argv[2] ?? ''));
if (!sessionDirectory.startsWith(`${privateRoot}${sep}`)) {
  throw new Error('Manifest must be inside the private production-readiness folder');
}
const assertPrivateMode = (path, expected) => {
  assert.equal(statSync(path).mode & 0o777, expected, 'Private file mode differs');
};
assertPrivateMode(privateRoot, 0o700);
assertPrivateMode(sessionDirectory, 0o700);
assertPrivateMode(resolve(sessionDirectory, 'objects'), 0o700);

// Verify the saved records and every local object independently of the
// capture process. Only aggregate verification results go to stdout.
const manifestPath = resolve(sessionDirectory, 'manifest.json');
const recordsPath = resolve(sessionDirectory, 'records.json');
assertPrivateMode(manifestPath, 0o600);
assertPrivateMode(recordsPath, 0o600);
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const recordBytes = readFileSync(recordsPath);
const snapshot = JSON.parse(recordBytes.toString());
assert.equal(sha256(recordBytes), manifest.recordsSha256);
assert.equal(snapshot.source_ref, manifest.sourceRef);
assert.equal(snapshot.auth_links.length, manifest.authLinks);
assert.equal(snapshot.storage_objects.length, manifest.storageObjects);
assert.equal(manifest.copiedObjects.length, manifest.storageObjects);
for (const [tableName, rows] of Object.entries(snapshot.public_tables)) {
  assert.equal(rows.length, manifest.publicTableCounts[tableName]);
}

const sourcePaths = new Set(
  snapshot.storage_objects.map((object) => `${object.bucket_id}\0${object.name}`),
);
let copiedBytes = 0;
for (const object of manifest.copiedObjects) {
  assert.equal(object.error, undefined, 'Manifest includes a failed object download');
  const sourcePath = `${object.bucket}\0${object.path}`;
  assert.ok(sourcePaths.delete(sourcePath), 'Object is absent or duplicated in source list');
  assert.equal(object.localName, `${sha256(sourcePath)}.bin`);
  const localPath = resolve(sessionDirectory, 'objects', object.localName);
  assertPrivateMode(localPath, 0o600);
  const bytes = readFileSync(localPath);
  assert.equal(bytes.length, object.bytes);
  assert.equal(sha256(bytes), object.sha256);
  copiedBytes += bytes.length;
}
assert.equal(sourcePaths.size, 0, 'Some Storage objects were not copied');
assert.equal(manifest.failedDownloads, 0);
assert.equal(manifest.storageMetadataStable, true);

const dogRows = new Map(snapshot.public_tables.dogs.map((dog) => [dog.id, dog]));
const imagePaths = new Set(snapshot.public_tables.dog_images.map(
  (image) => `${image.bucket_id}\0${image.storage_path}`,
));
const imageRowsWithoutObject = [...imagePaths]
  .filter((path) => !snapshot.storage_objects.some(
    (object) => `${object.bucket_id}\0${object.name}` === path,
  )).length;
const untrackedLegacyObjects = {
  activeDog: 0,
  softDeletedDog: 0,
  missingDog: 0,
};
for (const object of snapshot.storage_objects) {
  const match = object.bucket_id === 'users'
    ? object.name.match(/^[0-9a-f-]+\/dogs\/([0-9a-f-]+)\/(primary|other)\/[^/]+$/u)
    : null;
  if (!match || imagePaths.has(`${object.bucket_id}\0${object.name}`)) {
    continue;
  }
  const dog = dogRows.get(match[1]);
  if (!dog) {
    untrackedLegacyObjects.missingDog += 1;
  } else if (dog.deleted_at) {
    untrackedLegacyObjects.softDeletedDog += 1;
  } else {
    untrackedLegacyObjects.activeDog += 1;
  }
}

console.log(JSON.stringify({
  sourceRef: manifest.sourceRef,
  publicTables: Object.keys(manifest.publicTableCounts).length,
  publicRows: Object.values(manifest.publicTableCounts)
    .reduce((sum, count) => sum + count, 0),
  authLinks: manifest.authLinks,
  verifiedObjects: manifest.copiedObjects.length,
  copiedBytes,
  privateModes: 'verified',
  localChecksums: 'verified',
  imageRowsWithoutObject,
  untrackedLegacyObjects,
}));
