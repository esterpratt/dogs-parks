import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { resolve, sep } from 'node:path';
import { SOURCE_REF } from '../staging/runtime.mjs';

// Verify a private logical dump without printing personal rows or SQL bodies.
// The historical snapshot is a comparison point, not a live consistency lock.
const privateRoot = realpathSync(resolve('.private/production-readiness'));
const dumpDirectory = realpathSync(resolve(process.argv[2] ?? ''));
const snapshotDirectory = realpathSync(resolve(process.argv[3] ?? ''));
for (const directory of [dumpDirectory, snapshotDirectory]) {
  assert.ok(directory.startsWith(`${privateRoot}${sep}`));
  assert.equal(statSync(directory).mode & 0o777, 0o700);
}

const dumpManifest = JSON.parse(readFileSync(resolve(dumpDirectory, 'manifest.json')));
const snapshotManifest = JSON.parse(readFileSync(resolve(snapshotDirectory, 'manifest.json')));
assert.equal(dumpManifest.sourceRef, SOURCE_REF);
assert.equal(snapshotManifest.sourceRef, SOURCE_REF);

const verifyFile = (name, expected) => {
  const file = resolve(dumpDirectory, name);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const bytes = readFileSync(file);
  assert.equal(bytes.length, expected.bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected.sha256);
  return bytes.toString('utf8');
};

const schema = verifyFile('public-schema.sql', dumpManifest.schema);
const data = verifyFile('public-data.sql', dumpManifest.data);
const schemaTables = [...schema.matchAll(
  /^CREATE TABLE IF NOT EXISTS "public"\."([a-z][a-z0-9_]*)" \(/gmu,
)].map((match) => match[1]);
const rowCounts = {};
let currentTable;
for (const line of data.split('\n')) {
  const copy = /^COPY "public"\."([a-z][a-z0-9_]*)" \(.+\) FROM stdin;$/u.exec(line);
  if (copy) {
    assert.equal(currentTable, undefined, 'Nested COPY block');
    currentTable = copy[1];
    assert.equal(rowCounts[currentTable], undefined, 'Duplicate table COPY block');
    rowCounts[currentTable] = 0;
  } else if (currentTable && line === '\\.') {
    currentTable = undefined;
  } else if (currentTable) {
    rowCounts[currentTable] += 1;
  }
}
assert.equal(currentTable, undefined, 'Unterminated COPY block');
assert.deepEqual(Object.keys(rowCounts).sort(), schemaTables.sort());

const changedTables = Object.keys(rowCounts).filter(
  (table) => rowCounts[table] !== snapshotManifest.publicTableCounts[table],
);
const result = {
  sourceRef: SOURCE_REF,
  schemaTables: schemaTables.length,
  dataTables: Object.keys(rowCounts).length,
  dataRows: Object.values(rowCounts).reduce((sum, count) => sum + count, 0),
  tableCountsMatchPreviousSnapshot: changedTables.length === 0,
  changedTables,
  hashesAndPermissionsVerified: true,
};
writeFileSync(resolve(dumpDirectory, 'verification.json'), JSON.stringify(result, null, 2), {
  flag: 'wx',
  mode: 0o600,
});
console.log(JSON.stringify(result));
