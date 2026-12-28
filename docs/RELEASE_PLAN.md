# KlavHub release plan

Last updated: 2026-12-28 (Israel time).

This is the central overview of active branches, pending releases and the order of deployment across Web, iOS and Android. Detailed verification and release evidence remain in the linked project documents. Update this plan when a branch, store review, merge or deployment changes status.

## Current deployment status

| Platform | Current status | Next action |
|---|---|---|
| Web | The ownership release (`6214d66`), location fix (`7d80a35`) and appearance fix (`8337530`) were pushed to main and deployed on 2026-12-28. The Web ownership flag is enabled. | Verify photo upload/deletion, dog edits and the shared ownership journey in production. |
| iOS | Version 1.2.5 (14) was previously reported published. Version 1.2.6 (15), including shared ownership, was submitted for review on 2026-12-26 and approved by Apple, as reported by Ester on 2026-12-27. Public release is not confirmed. | Obtain separate public release approval, release and verify availability. This does not depend on Android. |
| Android | Version 1.0.10 (12) was previously reported published. Version 1.0.11 (13), including shared ownership, was submitted for review on 2026-12-26. | Confirm Google Play approval, review the device compatibility warning and obtain separate publication approval. |
| Supabase production | Ownership migrations, photo reconciliation, server functions and scheduled worker deployment completed. The write gate is open. Ownership is enabled for iOS build 15, Android build 13 and, since 2026-12-28, Web build 1. Photo access was restricted by migration `20261228120000` on 2026-12-28 and verified for guests; dog photos now require sign-in. Migration `20261228180000` made the legacy `users` bucket private the same day; its 26 files are retained, and app versions older than iOS 1.2.5 and Android 1.0.10 no longer show dog photos. | Verify production Web behavior. Do not disable the Web flag while the release client is live: it would return to the blocked legacy photo path. |

Store review and publication status is based on the last recorded handoff. Live store availability and Vercel deployment status were not independently refreshed for this documentation update.

## Active Git branches

Git snapshot from 2026-12-26, before this documentation update. Remote-tracking refs reflect the locally available Git state.

| Branch | Last recorded commit | Status and contents | Pending action |
|---|---|---|---|
| `main` | `8337530`, followed by this documentation update | Matches `origin/main`; includes the ownership release and both fixes since 2026-12-28 | Source for the next native release. |
| `release/multi-owner-2026-12-26` | `6214d66` | Pushed and matches its remote-tracking branch; merged into `main` on 2026-12-28. Includes shared dog ownership, security upgrades, notification and gallery corrections. | None. The branch can be cleaned up after Web verification. |
| `fix/initial-map-location` | `7d80a35` (fix `aa3ef97`) | Merged into `main` and deployed to the Web on 2026-12-28. All 135 unit tests, lint, build and browser checks passed. | Verify on iPhone and Android emulator before the next native release. |
| `fix/system-theme-menu` | `8337530` (fix `f38919d`) | Merged into `main` and deployed to the Web on 2026-12-28. All 138 unit tests, lint, build and browser checks passed. | Verify on iPhone and Android emulator before the next native release. |

The branch ancestry is linear:

```text
origin/main
  └─ main (local)
      └─ release/multi-owner-2026-12-26
          └─ fix/initial-map-location
              └─ fix/system-theme-menu
```

A push to main automatically publishes the Web client. Preserve the separate deployment checkpoints by merging the branches in this order.

## Ordered rollout checklist

### 1. Shared dog ownership release

- [x] Complete production migration, server deployment, activation, production reviewer journey and physical iPhone Push verification.
- [x] Build, sign, upload and submit iOS 1.2.6 (15) and Android 1.0.11 (13).
- [x] Apple approved iOS 1.2.6 (15), as reported by Ester on 2026-12-27.
- [ ] Confirm that Google Play approved Android 1.0.11 (13). This does not block the Web release.
- [x] Verify production read-only: the ownership flags for each platform and the block on legacy direct dog-photo writes. Verified 2026-12-28; legacy writes are blocked.
- [x] Obtain separate authorization and enable the Web ownership flag immediately before the push. Ester authorized it; enabled with minimum build 1 and verified in the database on 2026-12-28. This may expose shared ownership on the currently live Web client.
- [x] Merge only `release/multi-owner-2026-12-26` into `main` and push. Fast-forwarded to `6214d66` on 2026-12-28 after lint, 132 unit tests and build passed.
- [x] Verify the Vercel production deployment. The live site served the release code on 2026-12-28; signed-in behavior is covered by the next item.
- [x] Verify production Web viewing on 2026-12-28: guest map, parks and park page, guest block on dog pages, signed-in dog list, dog page, photos, gallery and the owners tab of a solo dog.
- [ ] Verify production Web changes: photo upload and deletion, solo dog edits and the shared ownership journey.

**Why the flag comes before the push (code review, 2026-12-27; not tested in production):** the release client selects the dog API by the Web flag in `src/services/dog-backend.ts`. While the flag is off it uses the legacy photo path, whose direct writes were disabled in the production cutover, so photo uploads are expected to fail and displayed photos may be stale. The currently live client selects the new API when the compatibility table exists, regardless of the flag. This order replaces the earlier plan to deploy first and enable the flag afterwards, and the earlier gate that waited for both store approvals.

- [ ] Confirm public release authorization for each native store, complete publication and verify actual availability and installed versions. Address the recorded Android compatibility warning before the publication decision.

Detailed checklist: [Shared ownership store and Web release](dog-ownership/MULTI_OWNER_TO_STORES_CHECKLIST.md). Production evidence: [Production execution record](dog-ownership/MULTI_OWNER_PRODUCTION_EXECUTION_DRAFT.md).

### 2. Initial map-location fix

- [x] Implement the fix and pass automated checks.
- [x] Verify on Web (2026-12-28): launch without a saved location while location is denied, repeat launch with a saved location, live fix from a distant location (simulated) and explicit recentering.
- [ ] Verify the same journeys on a physical iPhone and the Android emulator.
- [x] Merge `fix/initial-map-location` into `main`, push, and verify the Web deployment.

Task: [Fix location](https://app.notion.com/p/18b4e04c2ff180c88120e8ce5adc4256).

### 3. Device appearance and guest menu fix

- [x] Implement the fix and pass automated checks.
- [x] Verify on Web as a guest (2026-12-28): device preference, system changes in automatic mode, manual override, persistence after reload, return to system mode and menu access.
- [ ] Verify the same journeys on a physical iPhone and the Android emulator, and menu access for signed-in users.
- [x] Merge `fix/system-theme-menu` into `main`, push, and verify the Web deployment.

No additional database migration is needed for either client fix.

### 4. Next native release

Recommended scope: ship the location and appearance fixes together in the next iOS and Android update. Final scope remains open for Ester's decision.

- [ ] Agree on the scope after both fixes are verified. If additional fixes are ready, review them for inclusion.
- [ ] Confirm available version and build numbers in both consoles before creating release candidates. The next versions have not yet been assigned.
- [ ] Run lint, unit tests, build and diff checks against the final merged source.
- [ ] Build and sign both native candidates; verify matching Web assets, production backend configuration, native installed versions and the two fix journeys on iPhone and Android emulator.
- [ ] Prepare release notes and obtain store upload/review-submission approval. Submit both candidates and track review status.
- [ ] Obtain public release approval, publish and verify actual store availability and installation on each platform.

## Other existing branches

The following local branch tips were already included in the named integration or release branch at the snapshot. There is no separate merge in the current release sequence for these branches.

| Already included in | Branches |
|---|---|
| `origin/main` | `chore/api-36-security-update`, `chore/codex-project-setup`, `chore/ios-1.2.3-release`, `docs/multi-owner-release-sequence`, `fix/device-token-registration`, `fix/firebase-build` |
| Local `main` | `chore/production-preservation-manifest`, `docs/multi-owner-docker-recheck`, `docs/multi-owner-release-decision-tree`, `fix/multi-owner-backend-gate`, `test/multi-owner-compatibility-rehearsal` |
| `release/multi-owner-2026-12-26` | `chore/security-dependencies-2026-12`, `fix/dog-gallery-primary-photo`, `test/ownership-write-control-matrix` |

Two older remote-tracking branches contain commits outside the current ownership release history:

| Remote-tracking branch | Outstanding history | Status |
|---|---|---|
| `origin/feature/multi-owner` | 4 commits outside the release history | Older ownership branch. Review its unique commits before any cleanup or further merge. |
| `origin/feature/popup-additions` | 1 commit outside the release history | Older park popup design branch. Review separately if applicable to future work. |

Other legacy remote-tracking branch tips are ancestors of local main. Review historical branches before deleting them; follow the normal local task-branch cleanup workflow after verified merges.
