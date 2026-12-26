# KlavHub release plan

Last updated: 2026-12-26 (Israel time).

This is the central overview of active branches, pending releases and the order of deployment across Web, iOS and Android. Detailed verification and release evidence remain in the linked project documents. Update this plan when a branch, store review, merge or deployment changes status.

## Current deployment status

| Platform | Current status | Next action |
|---|---|---|
| Web | The last recorded remote main is `f1c4df3`. The ownership release is still pending. | After both native ownership reviews are approved, merge the ownership release, push main and verify Vercel production. |
| iOS | Version 1.2.5 (14) was previously reported published. Version 1.2.6 (15), including shared ownership, was submitted for review on 2026-12-26. | Confirm Apple approval and obtain separate public release approval. |
| Android | Version 1.0.10 (12) was previously reported published. Version 1.0.11 (13), including shared ownership, was submitted for review on 2026-12-26. | Confirm Google Play approval, review the device compatibility warning and obtain separate publication approval. |
| Supabase production | Ownership migrations, photo reconciliation, server functions and scheduled worker deployment completed. The write gate is open. Ownership is enabled for iOS build 15 and Android build 13; Web remains disabled. | Verify the current flags and production health at the Web rollout. Enable Web ownership only after the existing separate authorization and verification. |

Store review and publication status is based on the last recorded handoff. Live store availability and Vercel deployment status were not independently refreshed for this documentation update.

## Active Git branches

Git snapshot from 2026-12-26, before this documentation update. Remote-tracking refs reflect the locally available Git state.

| Branch | Last recorded commit | Status and contents | Pending action |
|---|---|---|---|
| `main` | `b1191e6` | Local integration branch, 20 commits ahead of `origin/main` | Keep the current release gate until both native ownership approvals. |
| `release/multi-owner-2026-12-26` | `6214d66` | Pushed and matches its remote-tracking branch; 22 commits ahead of local main. Includes shared dog ownership, security upgrades, notification and gallery corrections. | Merge first, then push main and verify Web deployment. |
| `fix/initial-map-location` | `7d80a35` (fix `aa3ef97`) | Local branch based on the ownership release, two commits ahead. All 135 unit tests, lint, build and diff checks passed. | Verify on the updated main and devices, then merge second. |
| `fix/system-theme-menu` | `c9a5bbb` (fix `f38919d`) | Local branch based on the map-location fix. All 138 unit tests, lint, build and diff checks passed. | Verify automatic and manual appearance on Web and devices, then merge third. |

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
- [ ] Confirm that both versions have passed store review.
- [ ] After both approvals, merge `release/multi-owner-2026-12-26` into `main`, push and verify the Vercel production deployment.
- [ ] Verify production Web behavior with the upgraded backend, including guest access and signed-in legacy solo operations. Confirm the Web compatibility state and obtain the existing separate authorization before enabling ownership on Web. Once enabled, verify the shared ownership journey.
- [ ] Confirm public release authorization for each native store, complete publication and verify actual availability and installed versions. Address the recorded Android compatibility warning before the publication decision.

Detailed checklist: [Shared ownership store and Web release](dog-ownership/MULTI_OWNER_TO_STORES_CHECKLIST.md). Production evidence: [Production execution record](dog-ownership/MULTI_OWNER_PRODUCTION_EXECUTION_DRAFT.md).

### 2. Initial map-location fix

- [x] Implement the fix and pass automated checks.
- [ ] After the ownership Web deployment, verify the branch against the updated main. Cover first launch without a saved location, repeat launch with a saved location, first live location fix from a distant location and explicit recentering on Web, physical iPhone and Android emulator.
- [ ] Merge `fix/initial-map-location` into `main`, push, and verify the Web deployment.

Task: [Fix location](https://app.notion.com/p/18b4e04c2ff180c88120e8ce5adc4256).

### 3. Device appearance and guest menu fix

- [x] Implement the fix and pass automated checks.
- [ ] After the location Web deployment, verify the branch against the updated main. Cover initial device light/dark preference, system changes while automatic mode is selected, explicit light/dark override, persistence after relaunch, switching back to system mode and menu access for guests and signed-in users on Web, physical iPhone and Android emulator.
- [ ] Merge `fix/system-theme-menu` into `main`, push, and verify the Web deployment.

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
