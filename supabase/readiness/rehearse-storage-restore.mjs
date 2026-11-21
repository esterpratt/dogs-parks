import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants, copyFileSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';

const privateRoot = realpathSync(resolve('.private/production-readiness'));
const sessionDirectory = realpathSync(resolve(process.argv[2] ?? ''));
assert.ok(sessionDirectory.startsWith(`${privateRoot}${sep}`));
const manifest = JSON.parse(readFileSync(resolve(sessionDirectory, 'manifest.json'), 'utf8'));
const restoredDirectory = resolve(sessionDirectory, 'restored-objects');
mkdirSync(restoredDirectory, { mode: 0o700 });

let bytesRestored = 0;
for (const object of manifest.copiedObjects) {
  // The hash based filename keeps the private restore fixture path safe.
  assert.match(object.localName, /^[0-9a-f]{64}\.bin$/u);
  const source = resolve(sessionDirectory, 'objects', object.localName);
  const target = resolve(restoredDirectory, object.localName);
  copyFileSync(source, target, constants.COPYFILE_EXCL);
  const restoredBytes = readFileSync(target);
  const checksum = createHash('sha256').update(restoredBytes).digest('hex');
  assert.equal(checksum, object.sha256);
  assert.equal(restoredBytes.length, object.bytes);
  assert.equal(statSync(target).mode & 0o777, 0o600);
  bytesRestored += restoredBytes.length;
}

console.log(JSON.stringify({ restoredObjects: manifest.copiedObjects.length,
  bytesRestored, checksums: 'verified', target: 'private isolated folder' }));
