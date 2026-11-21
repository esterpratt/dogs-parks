import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { resolve, sep } from 'node:path';
import { SOURCE_REF } from '../staging/runtime.mjs';

// Restore only a captured public SQL dump into a throwaway PostgreSQL 15.8
// container with no network. Managed Auth/Storage recovery is outside scope.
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
const snapshotBytes = readFileSync(resolve(snapshotDirectory, 'records.json'));
assert.equal(createHash('sha256').update(snapshotBytes).digest('hex'),
  snapshotManifest.recordsSha256);
const snapshot = JSON.parse(snapshotBytes);
const expectedCounts = snapshotManifest.publicTableCounts;
const tableNames = Object.keys(expectedCounts);
assert.ok(tableNames.every((name) => /^[a-z][a-z0-9_]*$/u.test(name)));
const containerName = `klavhub-dump-restore-${randomUUID().slice(0, 8)}`;
const runId = randomUUID();
const password = 'local-only-restore-2026';
let containerCreated = false;
const startedAt = Date.now();

const writePrivate = (name, value) => {
  writeFileSync(resolve(dumpDirectory, name), value, { flag: 'wx', mode: 0o600 });
};
const docker = (argumentsList, options = {}) => {
  const result = spawnSync('docker', argumentsList, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  });
  if (result.error || result.status !== 0) {
    writePrivate(`restore-${runId}-error.log`,
      `${result.stdout ?? ''}\n${result.stderr ?? ''}\n${result.error ?? ''}`);
    throw new Error(`Isolated restore command failed: ${argumentsList.slice(0, 2).join(' ')}`);
  }
  return result.stdout;
};
const psql = (argumentsList, options = {}) => docker([
  'exec', '-i', '-e', `PGPASSWORD=${password}`, containerName,
  'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
  ...argumentsList,
], {
  // docker exec -i needs a pipe when feeding the private SQL file on stdin.
  stdio: options.input ? ['pipe', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe'],
  ...options,
});

try {
  docker([
    'run', '-d', '--network', 'none', '--name', containerName,
    '-e', `POSTGRES_PASSWORD=${password}`,
    'supabase/postgres:15.8.1.040',
  ]);
  containerCreated = true;
  let ready = false;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const probe = spawnSync('docker', [
      'exec', containerName, 'pg_isready', '-U', 'postgres', '-d', 'postgres',
    ], { stdio: 'ignore' });
    if (probe.status === 0) {
      ready = true;
      break;
    }
    spawnSync('sleep', ['1'], { stdio: 'ignore' });
  }
  assert.ok(ready, 'Isolated PostgreSQL did not become ready');
  // The image briefly accepts connections during initialization before it
  // restarts into its steady server. Wait for that handoff to finish.
  spawnSync('sleep', ['5'], { stdio: 'ignore' });
  const stableProbe = spawnSync('docker', [
    'exec', containerName, 'pg_isready', '-U', 'postgres', '-d', 'postgres',
  ], { stdio: 'ignore' });
  assert.equal(stableProbe.status, 0, 'PostgreSQL was not ready after startup');

  const schema = readFileSync(resolve(dumpDirectory, 'public-schema.sql'), 'utf8');
  const data = readFileSync(resolve(dumpDirectory, 'public-data.sql'));
  // The public dump refers to Supabase-managed extension functions but omits
  // their schemas. Recreate only the reviewed local moddatetime dependency.
  psql(['-q', '-c',
    'CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS moddatetime WITH SCHEMA extensions;',
  ]);
  const outboundTriggers = new Set([
    'newParkHook', 'reportParkHook', 'reviewReportCountHook',
    'sendPushNotification',
  ]);
  let omittedOutboundTriggers = 0;
  const localSchema = schema.split('\n').filter((line) => {
    const trigger = /^CREATE OR REPLACE TRIGGER "([^"]+)" .*EXECUTE FUNCTION "supabase_functions"\./u.exec(line);
    if (!trigger) {
      return true;
    }
    assert.ok(outboundTriggers.has(trigger[1]), 'Unexpected outbound trigger');
    omittedOutboundTriggers += 1;
    return false;
  }).join('\n');
  assert.equal(omittedOutboundTriggers, 4, 'Outbound trigger inventory changed');
  psql(['-q', '-1'], { input: localSchema });
  // The public-only dump intentionally lacks Auth identities. Disable FK
  // triggers during this data check; it is not a service recovery rehearsal.
  psql(['-q', '-1'], {
    input: Buffer.concat([
      Buffer.from('SET LOCAL session_replication_role = replica;\n'),
      data,
    ]),
  });

  const counts = {};
  for (const tableName of tableNames) {
    counts[tableName] = Number(psql([
      '-A', '-t', '-q', '-c', `SELECT count(*) FROM public."${tableName}";`,
    ]).trim());
    assert.equal(counts[tableName], expectedCounts[tableName],
      `Restored row count differs for ${tableName}`);
  }
  const canonicalValue = (value) => {
    if (Array.isArray(value)) {
      return value.map(canonicalValue);
    }
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, canonicalValue(entry)]));
    }
    if (typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:/u.test(value)) {
      return new Date(value).toISOString();
    }
    return value;
  };
  for (const tableName of tableNames) {
    const rows = JSON.parse(psql(['-A', '-t', '-q', '-c',
      `SELECT coalesce(jsonb_agg(to_jsonb(row)), '[]'::jsonb) FROM public."${tableName}" row;`,
    ]));
    const expected = snapshot.public_tables[tableName]
      .map((row) => JSON.stringify(canonicalValue(row))).sort();
    const actual = rows.map((row) => JSON.stringify(canonicalValue(row))).sort();
    assert.equal(actual.length, expected.length, `Restored count differs for ${tableName}`);
    assert.ok(actual.every((row, index) => row === expected[index]),
      `Restored values differ for ${tableName}`);
  }
  const evidence = {
    sourceRef: SOURCE_REF,
    network: 'none',
    databaseImage: 'supabase/postgres:15.8.1.040',
    publicTables: tableNames.length,
    publicRows: Object.values(counts).reduce((sum, count) => sum + count, 0),
    countsMatchPriorSnapshot: true,
    publicRowValuesMatchPriorSnapshot: true,
    omittedOutboundTriggers,
    serviceRestore: false,
    elapsedMs: Date.now() - startedAt,
  };
  writePrivate(`restore-${runId}-evidence.json`, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence));
} finally {
  if (containerCreated) {
    try {
      const logs = spawnSync('docker', ['logs', containerName], {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      });
      writePrivate(`restore-${runId}-container.log`,
        `${logs.stdout ?? ''}\n${logs.stderr ?? ''}`);
    } finally {
      // Never leave copied personal data in a running or reusable container.
      spawnSync('docker', ['rm', '-f', containerName], { stdio: 'ignore' });
    }
  }
}
