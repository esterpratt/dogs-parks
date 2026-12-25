import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { querySource } from '../staging/runtime.mjs';

const containerName = process.argv[2] ?? 'klavhub-schema-fingerprint';
assert.match(containerName, /^klavhub-[a-z0-9-]+$/u);
const docker = (argumentsList) => execFileSync('docker', argumentsList,
  { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }).trim();
assert.equal(docker(['inspect', '--format', '{{.HostConfig.NetworkMode}}', containerName]), 'none');

// Compare catalog structure only. Function bodies, defaults, policy expressions,
// data rows and credentials never leave their respective databases.
const schemaQuery = `BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;
SELECT jsonb_build_object(
  'columns', (SELECT coalesce(jsonb_agg(jsonb_build_array(c.relname,a.attname,
    format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attgenerated)
    ORDER BY c.relname,a.attnum), '[]'::jsonb)
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_attribute a ON a.attrelid=c.oid
    WHERE n.nspname='public' AND c.relkind IN ('r','p')
      AND a.attnum>0 AND NOT a.attisdropped),
  'tables', (SELECT coalesce(jsonb_agg(jsonb_build_array(c.relname,c.relrowsecurity,
    c.relforcerowsecurity) ORDER BY c.relname), '[]'::jsonb)
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p')),
  'constraints', (SELECT coalesce(jsonb_agg(jsonb_build_array(c.relname,con.conname,
    con.contype,pg_get_constraintdef(con.oid)) ORDER BY c.relname,con.conname), '[]'::jsonb)
    FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'),
  'triggers', (SELECT coalesce(jsonb_agg(jsonb_build_array(c.relname,t.tgname,t.tgenabled)
    ORDER BY c.relname,t.tgname), '[]'::jsonb)
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND NOT t.tgisinternal),
  'policies', (SELECT coalesce(jsonb_agg(jsonb_build_array(c.relname,p.polname,
    p.polcmd,p.polpermissive) ORDER BY c.relname,p.polname), '[]'::jsonb)
    FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'),
  'routines', (SELECT coalesce(jsonb_agg(jsonb_build_array(p.proname,
    pg_get_function_identity_arguments(p.oid),p.prokind,p.prosecdef)
    ORDER BY p.proname,pg_get_function_identity_arguments(p.oid)), '[]'::jsonb)
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public'),
  'indexes', (SELECT coalesce(jsonb_agg(jsonb_build_array(c.relname,i.relname,
    pg_get_indexdef(i.oid)) ORDER BY c.relname,i.relname), '[]'::jsonb)
    FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid
    JOIN pg_class c ON c.oid=x.indrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public'),
  'policy_expressions', (SELECT coalesce(jsonb_agg(jsonb_build_array(c.relname,
    p.polname,md5(coalesce(pg_get_expr(p.polqual,p.polrelid),'')),
    md5(coalesce(pg_get_expr(p.polwithcheck,p.polrelid),'')))
    ORDER BY c.relname,p.polname), '[]'::jsonb)
    FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'),
  'routine_bodies', (SELECT coalesce(jsonb_agg(jsonb_build_array(p.proname,
    pg_get_function_identity_arguments(p.oid),md5(pg_get_functiondef(p.oid)))
    ORDER BY p.proname,pg_get_function_identity_arguments(p.oid)), '[]'::jsonb)
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public')
) AS fingerprint;`;
const source = querySource(schemaQuery)[0].fingerprint;
const localPassword = process.argv[2] ? 'local-only-restore-2026' : 'local-only-schema-2026';
const local = JSON.parse(docker(['exec', '-e', `PGPASSWORD=${localPassword}`,
  containerName, 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-Atqc', schemaQuery]));

const differences = {};
for (const category of Object.keys(source)) {
  const sourceRows = new Set(source[category].map((row) => JSON.stringify(row)));
  const localRows = new Set(local[category].map((row) => JSON.stringify(row)));
  // Output object names only; definitions stay in process memory.
  const names = (rows) => rows.map((row) => JSON.parse(row).slice(0, 2).join('.'));
  differences[category] = {
    sourceCount: sourceRows.size,
    localCount: localRows.size,
    sourceOnly: names([...sourceRows].filter((row) => !localRows.has(row))),
    localOnly: names([...localRows].filter((row) => !sourceRows.has(row))),
  };
}
console.log(JSON.stringify(differences));
