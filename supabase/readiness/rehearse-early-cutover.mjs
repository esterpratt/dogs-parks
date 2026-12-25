import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { SOURCE_REF } from '../staging/runtime.mjs';

// Only run on the already restored, networkless PostgreSQL rehearsal. Record
// the same per-file transaction and ledger update proposed for production.
const container = 'klavhub-early-cutover-rehearsal';
const privateRoot = realpathSync('.private/production-readiness');
const directory = realpathSync(process.argv[2] ?? '');
assert.ok(directory.startsWith(`${privateRoot}${sep}`));
const inventory = JSON.parse(readFileSync(process.argv[3], 'utf8'));
assert.equal(inventory.sourceRef, SOURCE_REF);
assert.equal(inventory.pendingMigrations.length, 13);
assert.equal(execFileSync('docker', ['inspect', '--format', '{{.HostConfig.NetworkMode}}', container],
  { encoding: 'utf8' }).trim(), 'none');
const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const psql = (sql, logName) => {
  const result = spawnSync('docker', ['exec', '-i', container, 'psql',
    '-U', 'postgres', '-d', 'postgres', '-Atq', '-v', 'ON_ERROR_STOP=1'],
  { input: sql, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (logName) {
    writeFileSync(resolve(directory, logName), `${result.stdout ?? ''}\n${result.stderr ?? ''}`,
      { mode: 0o600, flag: 'wx' });
  }
  assert.equal(result.status, 0, `Rehearsal SQL failed; review private ${logName}`);
  return result.stdout.trim();
};
assert.equal(psql("SELECT to_regclass('private.dog_migration_write_control') IS NULL;"), 't');
assert.equal(psql("SELECT to_regclass('supabase_migrations.schema_migrations') IS NULL;"), 't');
psql(`BEGIN;
  CREATE SCHEMA IF NOT EXISTS supabase_migrations;
  CREATE TABLE supabase_migrations.schema_migrations (version text PRIMARY KEY, statements text[], name text);
  INSERT INTO supabase_migrations.schema_migrations(version) VALUES ${inventory.appliedVersions.map((version) => `(${quote(version)})`).join(',')};
  COMMIT;`, 'early-cutover-ledger.log');
const start = Date.now();
for (const migration of inventory.pendingMigrations) {
  assert.match(migration.name, /^\d{14}_[a-z0-9_]+\.sql$/u);
  const sql = readFileSync(resolve('supabase/migrations', migration.name), 'utf8');
  assert.equal(createHash('sha256').update(sql).digest('hex'), migration.sha256);
  const version = migration.name.slice(0, 14);
  psql(`BEGIN;\n${sql}\nINSERT INTO supabase_migrations.schema_migrations(version,name,statements)
    VALUES (${quote(version)},${quote(migration.name.slice(15, -4))},ARRAY[${quote(sql)}]);\nCOMMIT;`,
  `early-cutover-migration-${version}.log`);
}
const state = JSON.parse(psql(`SELECT json_build_object(
  'ledger', (SELECT count(*) FROM supabase_migrations.schema_migrations),
  'paused', (SELECT writes_paused FROM private.dog_migration_write_control WHERE singleton),
  'enabled_flags', (SELECT count(*) FROM public.app_feature_compatibility WHERE enabled));`));
assert.equal(state.ledger, inventory.appliedVersions.length + 13);
assert.equal(state.paused, true);
assert.equal(state.enabled_flags, 0);
console.log(JSON.stringify({ migrationsApplied: 13, durationMs: Date.now() - start, ...state }));
