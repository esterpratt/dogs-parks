import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { SOURCE_REF } from '../staging/runtime.mjs';

// Capture a private, read-only logical dump of public application tables.
// Supabase's CLI excludes managed Auth/Storage schemas, so this is not a full
// service backup or permission to restore/change production.
const linkedRef = readFileSync('supabase/.temp/project-ref', 'utf8').trim();
assert.equal(linkedRef, SOURCE_REF, 'The linked project must be production');
const privateRoot = realpathSync(resolve('.private/production-readiness'));
assert.equal(statSync(privateRoot).mode & 0o777, 0o700);
process.umask(0o077);
const sessionDirectory = mkdtempSync(resolve(privateRoot, 'public-db-dump-'));
chmodSync(sessionDirectory, 0o700);

const writePrivate = (name, value) => {
  const file = resolve(sessionDirectory, name);
  writeFileSync(file, value, { flag: 'wx', mode: 0o600 });
  chmodSync(file, 0o600);
};

const runDump = (name, flags) => {
  const file = resolve(sessionDirectory, name);
  const result = spawnSync('supabase', [
    'db', 'dump', '--linked', '--schema', 'public', '--file', file, ...flags,
  ], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 120_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  // CLI errors can include connection details. Save them only in the ignored
  // private directory and expose a generic failure to the terminal.
  writePrivate(`${name}.log`, `${result.stdout ?? ''}\n${result.stderr ?? ''}`);
  if (result.error || result.status !== 0) {
    throw new Error(`Private public-db dump failed at ${name}`);
  }
  chmodSync(file, 0o600);
  const bytes = readFileSync(file);
  assert.ok(bytes.byteLength > 100, `Unexpected empty ${name}`);
  return {
    bytes: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
};

const schema = runDump('public-schema.sql', []);
const data = runDump('public-data.sql', ['--data-only', '--use-copy']);
const manifest = {
  sourceRef: SOURCE_REF,
  capturedAt: new Date().toISOString(),
  cliVersion: spawnSync('supabase', ['--version'], { encoding: 'utf8' }).stdout.trim(),
  scope: 'public schema and data only; not Auth, Storage bytes or settings',
  schema,
  data,
};
writePrivate('manifest.json', JSON.stringify(manifest, null, 2));
console.log(JSON.stringify({
  sourceRef: SOURCE_REF,
  scope: 'public-only',
  schemaBytes: schema.bytes,
  dataBytes: data.bytes,
  privateManifestSaved: true,
}));
