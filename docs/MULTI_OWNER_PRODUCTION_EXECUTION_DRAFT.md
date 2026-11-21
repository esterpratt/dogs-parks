# Multi-owner production execution sheet — draft, blocked

Prepared 2026-11-21 for review and rehearsal. **Do not execute on production yet.** This is not authorization for SQL, Edge deployment, credential changes, `main` push, photo cutover or feature enablement. The sequence below has unresolved gates. The [release checklist](MULTI_OWNER_TO_STORES_CHECKLIST.md) separates the later store and activation stages.

## Target and currently verified baseline

| Item | Current evidence | Recheck at execution |
| --- | --- | --- |
| Source | Local `main` at `b54bb02` before this draft, ahead of `origin/main`; final release SHA is not frozen | Record exact commit and clean tree. A `main` push deploys public Web. |
| Production | Supabase ref `kbsjdfzpeianxhidguam`; read-only ledger check 2026-11-21 | Confirm project identity, PostgreSQL version, public schema, Auth/Storage configuration and grant/RLS drift. |
| Database | A fresh read-only 2026-11-21 query found six applied pre-feature versions, 18 dogs, 15 `dog_images` rows, and no `app_feature_compatibility` or `private.storage_jobs`; earlier public catalog had 23 tables. Twelve files below remain absent from the ledger. | Confirm exact ledger and counts in `BEGIN READ ONLY` before backup and again before migration. Never replay the fixture baseline or an applied file. |
| Records/files | Last captured 24 Auth identity links, 18 dogs including 3 soft-deleted, 15 image rows, 21 `users` and 37 `parks` objects. Five untracked old dog-photo objects were retained. | Fresh private per-record manifest and independent file check; investigate the active-dog exception without deletion. |
| Functions | Production `delete-user` v9 with gateway JWT verification; `process-dog-storage-jobs` absent (2026-11-21 list). | Verify deployed source/config and all consumers; version numbers alone are insufficient. |
| Staging | IOS and ANDROID flags false/minimum 0; WEB true/minimum 1 in a read-only 2026-11-21 check. | Preserve this test state; it is not production flag evidence. |
| CLI | Installed Supabase CLI `2.109.1`; checked `db query`, `db dump`, `migration up/list` and `functions deploy` help. `functions list` was used for a read-only production inventory. | Recheck installed CLI and exact command syntax before execution. No automatic upgrade. |

The 2026-11-20 private capture under ignored `.private/production-readiness/` is a preservation copy, **not** a full database/Auth/settings backup. Its local PostgreSQL 15.8 migration rehearsal did not deploy the real worker, prove service restore or test an installed old binary. No production change can rely on it alone.

**2026-11-21 partial logical backup:** `supabase/readiness/capture-public-db-dump.mjs` used the verified production link and installed CLI `2.109.1` to write private `public` schema and data SQL under ignored `.private/production-readiness/public-db-dump-c4oFZ4/` with `0700` directory / `0600` files. Schema size was 112,880 bytes and data size 304,052 bytes. `supabase/readiness/verify-public-db-dump.mjs` verified stored SHA-256 values, 23 schema/data tables and 1,682 COPY rows; per-table counts matched the previous private snapshot. The SQL and CLI logs may contain personal data or historic embedded credentials and must stay private. This has **not** been restored into a running service. Supabase's [CLI reference](https://supabase.com/docs/reference/cli/global-flags) says managed `auth` and `storage` schemas are excluded from its dump, while [Supabase backup guidance](https://supabase.com/docs/guides/platform/backups) says database backups omit Storage object bytes. Thus this public SQL dump plus the existing file capture is still not a full Auth/Storage/settings recovery proof.

The isolated `npm run test:supabase` suite passed again on 2026-11-21 with the installed CLI and Docker target. It includes legacy solo/photo calls, cutover read/write behavior, ownership authorization, new `delete-user` failure paths and local worker contracts. This does not close the representative-data worker or actual published-binary gaps.

On 2026-11-21, `supabase/staging/verify-legacy-account-deletion.mjs` passed against upgraded staging with a newly created, marked account, one solo dog and one old `users` photo. It sent the published `e91160c` id-only `{ id }` request to the deployed `delete-user`: Auth and the old photo were removed, and one service-authenticated invocation of the deployed worker completed the queued dog cleanup. Read-back found no unfinished job, dog or profile for that disposable account. The test began with zero unfinished staging jobs and legacy photo writes enabled. This proves the staging service path for one solo account, not the UI of an installed old binary, a shared-account deletion on staging, failed worker retry or representative production-data copy.

**Blocking overlap finding, 2026-11-21:** `supabase/staging/verify-published-photo-overlap.mjs` reconstructed the published `e91160c` table-presence photo path alongside an older direct `users` writer while both native flags were disabled. The published path reserved and finalized a private `dogs` image; two older direct images remained readable in `users` but absent from the `dog_images` list. The disposable files and dog were removed. Therefore the previously proposed period of “backend upgraded, flags disabled, old photo writes open, waiting for store versions” is **not a compatible stable state**. With Ester's update-boundary choice, the candidate sequence is: publish tested new apps with their old-backend fallback first; then perform schema, photo pause/reconciliation and platform enablement in one controlled production window. This order still depends on an acceptable, tested store-review access path while the production feature is dormant and on a real write-control mechanism. Do not silently revert to an ongoing sync bridge or move the old-photo cutoff earlier without review.

Official [Apple App Review guidance](https://developer.apple.com/app-store/review/guidelines/) calls for full review access and a functioning backend; [Apple's review-information guide](https://developer.apple.com/help/app-review/before-submitting-for-review/complete-review/) asks where significant update features can be found. [Google Play's access guidance](https://support.google.com/googleplay/android-developer/answer/15748846) also calls for access to all functionality. **Inference:** submitting a multi-owner claim while the feature is dormant needs a tested reviewer path and accurate review notes. No per-reviewer server gate or routing exists in this source. Do not treat the “stores first” candidate as approved until this is resolved.

## Migration and Edge source lock

These are current SHA-256 values, not approval to run. Recompute after any edit; all twelve files must be in the same reviewed release commit. Migrations 5 and 7 extend enums, so retain the tested transaction boundaries.

| Order | Version / file suffix | SHA-256 |
| --- | --- | --- |
| 1 | `20260927193000_harden_existing_dog_ownership.sql` | `32077124489b4d5255d58218c8fe494f1aa45b399c82651fbb40f0c126b6f25b` |
| 2 | `20260928120000_add_dog_membership_foundation.sql` | `79ebb423f077924950557188c55de9ea7aca867ab44f51a7c41a9837eb1820ad` |
| 3 | `20261002120000_add_private_dog_image_foundation.sql` | `eae1ca51e3cb4a2ebf2bdfb746649b3d2803bd33174cb761b14c44eb64507d36` |
| 4 | `20261002150000_add_dog_ownership_actions.sql` | `cd89db5afc1f21e1046c42e6920f3fbc14f54d976016c19faf465ec20a1ba440` |
| 5 | `20261003100000_extend_dog_departure_enums.sql` | `423885e24a8444058a12ba92abfaa31d5bcd03a0156e01ee29bb933489d96aef` |
| 6 | `20261003110000_add_dog_transfer_departure.sql` | `2d69e4b4281f3a84f408fef6fcce54a4dd9eddc2db17375b0d3f3234cd0296da` |
| 7 | `20261003130000_extend_dog_deletion_enums.sql` | `49e4497f16dc1a92a98a676c828cad98c9f859e5868cce023f1a227aa52b132f` |
| 8 | `20261003140000_add_unanimous_dog_deletion.sql` | `b0414e650b14d60cf0f59e84832bfd3ea2060e312bcd2f37e6da19b44f9aba88` |
| 9 | `20261003150000_add_dog_client_capabilities.sql` | `49d4952456fdd558f8be7b7b3a07c561593589d9c2352b0c9abb9ccc8d1f0889` |
| 10 | `20261011100000_limit_transfer_acceptance_notification.sql` | `4c4d08d8ccf3a8b5aa07c8b2097cac24b05551a79dbdedc1e67621209d1c397a` |
| 11 | `20261011110000_add_dog_ownership_notification_preference.sql` | `a3c095415784b4bc5efe4eac7a97c7743e82e224b49bb8584fa215090438c2a6` |
| 12 | `20261027100000_reconcile_legacy_dog_images_before_cutover.sql` | `24ab5d4957564fc5499d66bca0e04168b290d8376c0ca8a1e7c782b154516acb` |

Current Edge source SHA-256: `delete-user/index.ts` `3a91b099c5006cd06d5008142ae62704a294360630fee8745cb5fa978406c0c1`; `process-dog-storage-jobs/index.ts` `c6f6c9503125ab19602612804e082040f42875bc541a776dd06a45d5a06ce337`. Include their import maps/shared modules and deployed gateway JWT settings in the final source lock. The worker checks the exact service-role bearer internally; its invoker/schedule is **not** present in this repository and must be defined and rehearsed without exposing a key.

## Hold points and candidate run order

| Hold | Operator action after approval | Evidence required before proceeding |
| --- | --- | --- |
| H0 — freeze | Name operator/approver, final source/CLI, exact old/new client IDs, webhook/secret consumers and independent recovery destination. Rehearse the store-review path and the new app's old-backend fallback. | No unexplained schema/ledger drift; old-client matrix, worker/Edge failures and full restore pass. |
| H1 — stores first | Under separate store approvals, publish the tested new native apps with ownership dormant and verify actual availability/installed builds. | Review access accepted; the new app still supports solo/photo flows against the old backend. If this cannot pass, stop and review a different sequence. |
| H2 — preserve | In the approved production window obtain **fresh, independent** full database including Auth backup and Storage object backup; verify file checksums and restore into a disposable destination. Capture private before-state manifest. | Restore application reads and Auth links; all previously known objects plus changes accounted for. Backup method, secure location and elapsed time recorded. |
| H3 — stop writes | Activate a rehearsed server-side control for dog/photo writes and account deletion across the non-atomic SQL/Edge and photo interval. A web banner is insufficient for installed apps. | Direct old/new clients and Edge endpoint probes confirm the pause; named rollback/forward repair available. |
| H4 — schema and Edge | Recheck target and ledger; run only the twelve pending migrations in order through a rehearsed CLI path. Coordinate `delete-user` with the new account-erasure RPC/FK; deploy exact reviewed handlers with JWT verification, explicit ref and no pruning. | Each migration committed once; grants/RLS/routines and old data checked. Account deletion never reaches an incompatible intermediate state. No normal writes are resumed here. |
| H5 — photo cutover | With the worker stopped, pause old direct `users` photo writes using the service-only switch, reconcile late changes, run a bounded worker drain and check every copied file/hash, primary choice, job state and retained old source. | Before/after manifest reconciled; no missing file or unexplained owner/main photo change. Older app photo edits will now fail as agreed. |
| H6 — enable and reopen | Set tested minimum native builds and enable one platform at a time; verify new app photo editing and solo/shared flows before reopening normal writes, then observe. | No stable period with the upgraded backend and invisible older direct uploads. Retained source files remain readable. |

For read-only checkpoints, use `supabase db query --linked --file <private-read-only-sql>` from the verified production-linked workdir; each SQL file must start with `BEGIN READ ONLY;` and end with `COMMIT;`. Never put secrets or personal rows into terminal output or Git. Before an eventual migration, `supabase migration list --linked` is a candidate ledger check; `supabase migration up --linked` is a **candidate only**, not a rehearsed production command. Confirm its exact pending set, transaction/enum behavior, failure handling and ledger writes on a disposable copy first. `supabase functions deploy delete-user process-dog-storage-jobs --project-ref kbsjdfzpeianxhidguam --use-api` is likewise only a command template; no deployment is authorized. Do not pass service-role keys on command lines.

## Stop and recovery rule

Stop at any missing record/file, hash mismatch, owner/primary inconsistency, broken solo old-client flow, unexpected grant/RLS exposure, failed worker job, deletion interval gap, missing backup or changed ledger. Keep feature flags off and legacy source files. Record the last committed step and live counts. Use the rehearsed forward repair or scoped restore for that checkpoint; do not automatically restore the database because Auth, Storage and post-backup writes are separate.

## Missing evidence before this sheet can be approved

1. Full database/Auth/settings and independent Storage **service restore** with measured commands/times and private locations; fresh per-record manifest and a handling decision for the five untracked old photo objects. The new public-only SQL dump has verified counts/hashes but does not close this gate.
2. Real `process-dog-storage-jobs` copy invocation and failed-copy/retry rehearsal on representative data; configured production invoker/schedule and credentials handled through secret storage. The staging synthetic deletion job passed, but did not exercise legacy image copy.
3. Released iOS/Android installed-binary photo writes, account deletion UI and remaining old-client matrix against upgraded staging. The `e91160c` table-presence image path and its mismatch with older direct writes were reproduced as service calls; its id-only account-deletion service request passed on one disposable staging account. Real installed UI and new-build old-backend fallback remain open.
4. A proven maintenance/write-control mechanism across SQL and Edge changes, including account deletion, plus webhook credential consumer inventory/rotation plan and exact grants/RLS review.
5. A reviewed store-review access path for dormant ownership, final source SHA, real store-installed build IDs, operator/window, migration command rehearsal, verified backup command and live preflight counts. This draft is not the final approval request.
