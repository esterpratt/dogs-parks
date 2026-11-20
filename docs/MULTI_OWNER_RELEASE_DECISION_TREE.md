# Multi-owner release decision tree

Prepared 2026-11-20. This is a plan inventory, not authorization to publish an app, push `main`, change production, or enable ownership. The detailed procedures remain in [the rollout plan](SUPABASE_PRODUCTION_ROLLOUT_PLAN.md), [the next-steps record](MULTI_OWNER_NEXT_STEPS.md), and [the release packet](NATIVE_SECURITY_RELEASE_PACKET.md). Recheck every live value before execution.

## 2026-11-20 focused compatibility checks

- The isolated Supabase suite passed after its runner was changed to apply all twelve ownership migrations in timestamp order. Its configured database image is `supabase/postgres:15.8.1.040`. A new contract reconstructed released solo-client table and `users` Storage calls against the upgraded local schema: dog create/read/edit/delete and photo upload/list/move/delete passed. It confirmed that a late legacy photo upload has no `dog_images` row before reconciliation. This is a synthetic local rehearsal, not a restore of production data.
- The same direct solo-dog and photo calls passed on upgraded staging with a verified synthetic account. Profile, friendship, park and notification reads also passed. The disposable dog and photo objects were removed and a read-only check found no matching leftovers. Staging's legacy photo-write switch was enabled for this test. This does not replace testing an installed old iOS or Android binary, or the old account-deletion call on staging.
- A production read-only aggregate inventory found 23 public tables, 24 Auth users, 37 `parks` Storage objects, 21 `users` Storage objects, six applied migration versions and twelve pending ownership files. Aggregate integrity checks found no Auth/profile mismatches, active dogs without an owner profile or matching primary member, or image rows whose Storage object is missing. Five legacy dog-photo objects have no image row: one belongs to an active dog with one existing image row; four have no current dog row. Preserve all five and review the active dog's photo in the full manifest before cutover.
- Automatic approval review rejected a proposed local copy of all production rows and Storage objects as overly broad sensitive-data collection without explicit authorization. The narrower aggregate inventory above succeeded. Full byte checksums, database/Storage backup and restored-copy proof remain open; do not infer them from counts.

## Current answer: plans are not all executable yet

| Workstream | Prepared | Still needed before execution |
| --- | --- | --- |
| Security release in stores | Signed iOS `1.2.5 (14)` and Android `1.0.10 (12)` artifacts and focused iPhone result | Exact Apple review status; Android Managed publishing `On` and `Changes in review`; separate approval for any further submission or public release |
| Data and photo preservation | Additive copy, retained legacy source paths, service-only write switch, final reconciliation and local contracts | Full current production manifest and independent database/Storage backups with a proved restore; review every exception |
| Old and mixed clients | Reconstructed solo-client calls pass locally and on upgraded staging; the new source has a platform/build compatibility gate | Actual installed-binary and remaining service-call matrix; decision about how long old photo edits remain supported; bridge if edits must continue after cutover |
| Production SQL and functions | Twelve ordered migration files, `delete-user` and storage-worker source; timestamp-order local PostgreSQL 15 contracts pass | Rehearsal on representative restored data; tested write control across the database/Edge gap; credentials and worker schedule; command/checksum/timing sheet |
| Multi-owner apps | Client journeys and staging Web ownership journey have passed | Higher native build IDs containing the compatibility fix; iOS/Android staging journeys; store approval and actual availability before platform enablement |
| Observation and recovery | Feature disable, retained sources and forward repair are described | Named operator/window, monitoring thresholds, tested retry and restored backup, and a supported old-client endpoint |

The production read-only check found six applied ledger entries and all twelve ownership migrations pending. Its aggregate counts were 24 Auth users and profiles, 18 dogs (three soft-deleted), 15 image metadata rows, 21 `users` Storage objects and zero `dogs` Storage objects. These are not a preservation manifest. The known staging `dogs.description` difference remains unchanged.

## Decisions to make before choosing a production date

1. **Old-app photo editing:** Choose either **continued editing** during the overlap, which requires a tested ongoing synchronization bridge from `users` to the new metadata/private copies, or **an explicit update boundary**, after which old apps can read retained photos but cannot upload, delete or change the main photo. Store publication alone does not prove old installations updated. Shared-dog writes from unsupported clients remain denied in either plan.
2. **Which binaries qualify:** Record the source hash and installed build for each platform. The current signed iOS/Android security candidates contain the earlier table-presence switch, not the local platform/build gate in `231f181`. Applying the ownership table can move those candidates to the new photo API while older apps still write to `users`. Rehearse that exact mix; do not count the local fix as shipped.
3. **Release sequence:** Decide the public go/no-go for the security release separately from the later multi-owner apps. Keep all production ownership flags disabled until the platform's tested app is publicly available and the photo plan is complete.

## Execution order and evidence gates

1. **Store review check.** Ester reports the exact Apple status and verifies Android Managed publishing and review state in the consoles. No new store action follows automatically from this check.
2. **Complete preparation without production writes.** Codex inventories all production record categories and Storage objects privately, compares migration ledger/schema, reconstructs released-client calls on staging, tests disabled and enabled clients, and audits webhook credential consumers. Prepare both photo-support branches above until Ester selects one.
3. **Rehearse on a disposable PostgreSQL 15 target.** Restore representative database and Storage data; apply the twelve migrations in timestamp order; test `delete-user` before/during/after the owner foreign-key change; deploy/invoke the worker; inject failed copies and post-Auth cleanup failure; prove backup restore and stop/forward-repair paths. Record commands, timings, counts, checksums and exceptions.
4. **Review the exact production sheet.** Include source/artifact IDs, target, ordered SQL hashes, function versions, worker invocation, write-control method, private backup locations, expected counts, verification queries, stop rules and operator. Request explicit approval only when this sheet is complete. A push to `main` deploys the public Web client and needs its own publication decision.
5. **Deploy the backend with ownership disabled, only after approval.** Take fresh independent database and Storage backups; activate rehearsed write control; apply only pending migrations; coordinate compatible `delete-user` and the worker; read back all three disabled flags, grants/RLS and preserved records/files. Stop at any unexplained mismatch. Do not enable a platform or pause old photo writes in this step unless its separately reviewed photo plan explicitly requires it.
6. **Prepare and release multi-owner clients.** Build higher iOS/Android IDs from source containing the compatibility fix, test both native platforms against upgraded staging, and seek separate approvals for store submission and public release. Verify actual availability and installed builds, not only acceptance or approval.
7. **Cut over photos and enable one platform at a time, only after approval.** If the update-boundary branch was chosen: stop the worker, pause legacy photo writes, reconcile late uploads/moves/deletions/main selection, drain and verify byte checksums, retain sources, set the tested minimum build, then enable one ready platform. If continued old-app editing was chosen: prove the ongoing bridge and its failure recovery before any platform depends on new metadata. Monitor each platform before enabling the next.

## What happens when a check fails

| Failure or unexpected state | Immediate action | Resume condition |
| --- | --- | --- |
| Store review delayed, rejected, or Managed publishing off | Leave production ownership disabled; do not treat a draft as a release | Corrected store state and separate release decision |
| Inventory count, owner, main photo or file checksum differs | Stop before SQL or enablement; preserve both copies and investigate | Reviewed reconciliation with before/after evidence |
| Released old client cannot complete a promised solo/photo flow | Stop the backend rollout; do not loosen shared-dog authorization broadly | Tested compatibility repair or agreed update boundary |
| Migration or `delete-user` interval fails | Keep write control; record completed steps and current state | Rehearsed forward repair or scoped restore, with Auth/Storage effects accounted for |
| Copy worker fails or queue remains incomplete | Keep flags off and legacy sources; inspect/retry without deleting source files | Verified copies and metadata with drained queue |
| Failure after a platform is enabled | Disable that platform's ownership flag, preserve evidence and sources; do not assume this reverses shared memberships | Reviewed forward repair and client/data checks |

No database restore is safe as an automatic response: Auth, Storage, app writes and SQL are not one transaction. Use only the rehearsed recovery procedure for the specific checkpoint.
