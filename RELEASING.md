# Releasing Perchling

The release checklist (spec 08-release §18, REL-CHK-18). [docs/development/releasing.md](docs/development/releasing.md) explains how `release.yml` decides, builds, tags and submits. This file is what the developer ticks off around it. Every release run's summary links here.

## Before the first candidate

- [ ] Build both launch packages from `release/2.0`. Verify that neither manifest requests the follow-up's optional notification permission.
- [ ] Verify the [direct release workflow](docs/development/releasing.md) on `main` at 1.5.0 with submissions disabled. Check branch protection, environments and independent Pages deployment.
- [ ] Verify the signed development add-on has its own ID, storage and consent. Rehearse upgrades of existing public and earlier development installations before bumping the version.
- [ ] Restore and test the original policy link and any required update feed. Follow the [rename order](.scratch/feature-health/issues/14-rename.md#order-of-changes) before building the final candidate. Keep both addresses if necessary.
- [ ] The manifest says Perchling: `name` "Perchling for YouTube™", `short_name` "Perchling", and the `description` in [store/listing/README.md](store/listing/README.md). The icons are Perch.
- [ ] The Firefox manifest declares `data_collection_permissions: {required: ["none"]}`. Spec §13's fallback applies only if a reviewer has objected.
- [ ] The [signed-in route table](.scratch/rebuild/issues/25-live-checks.md) is filled. The cookie lines in the disclosure, [the privacy policy](site/privacy/index.html), [the dashboard answers](store/cws-dashboard.md) and [the reviewer notes](store/notes/reviewer-full.md) match it. They stay together while a shipped route reads the session cookie.
- [ ] The Chrome Web Store developer account is ready: 2-Step Verification, the fee, the publisher name, a verified contact e-mail, and the trader or non-trader declaration. The Store listing and Privacy tabs are drafted from [store/listing/](store/listing/README.md) and [store/cws-dashboard.md](store/cws-dashboard.md).
- [ ] Test the existing Firefox listing and review access. Verify Chrome publisher access and identify the intended item before uploading.
- [ ] Once the site is live, the privacy policy joins the links in [.github/ISSUE_TEMPLATE/config.yml](.github/ISSUE_TEMPLATE/config.yml).
- [ ] The reviewer test account is ready, and `AMO_REVIEWER_LOGIN` is set as [the setup](docs/development/releasing.md#the-reviewer-test-account) describes.
- [ ] `server/` is retired, any deployment of the token broker is shut down, and its OAuth client is deleted.
- [ ] The screenshots are in `store/listing/` next to the promo images. AMO's listing icon, `assets/icon/amo-128.png`, is uploaded.

## Every release

- [ ] Record the candidate commit, package hashes and results in the [launch checks](.scratch/feature-health/issues/16-launch-checks.md#before-the-merge-to-main). Rehearse the build without submissions. Compare the manifests, signed files and source rebuild. Verify permissions, consent, privacy disclosures, screenshots and review instructions.
- [ ] Pass the [Windows schedule](.scratch/feature-health/issues/13-windows-verification.md#native-windows-runs), forced failures and signed-in checks on both sites in both browsers. Rehearse rollback and a higher fixed version on disposable profiles. Complete the accessibility, timing and running cost checks. Preserve failures and replace failed builds, except for the [Windows miss accepted in 2.0.0](.scratch/feature-health/issues/13-windows-verification.md#accepted-miss-in-200).
- [ ] Commit only the [redacted live record](docs/development/releasing.md#signed-in-evidence). Confirm monitoring has full coverage. Resolve serious reports and every blocker. Repeat missing or inconclusive checks on the same candidate, except for the [Music card clicks accepted as untested in 2.0.0](.scratch/feature-health/issues/16-launch-checks.md#music-card-clicks).
- [ ] Confirm the tag, draft and submission state. Enable Firefox submission only after every required check passes, apart from those two exceptions. Keep `PUBLISH_CWS=false`. Merge to `main` with a merge commit and compare both outputs against the rehearsed files.
- [ ] Submit Firefox on the existing listing. Upload the matching Chrome package to the intended public item and verify manual publication before requesting review.
- [ ] Verify a fresh Firefox install and the public in-place update from 1.4.5 for launch. Verify the signed file, listing ID, migration and version. Record the time. Publish the matching GitHub draft and check all downloads.
- [ ] Check reports, reviews and automated tests daily. Follow [seven stable days](.scratch/feature-health/issues/16-launch-checks.md#seven-stable-days) including signed-in tests at each end. Replace the Chrome submission after a Firefox fix. Restart the count when the public replacement is verified.
- [ ] Before publishing Chrome, confirm approval and repeat the [live checks](.scratch/feature-health/issues/16-launch-checks.md#before-chrome-publication). Verify the live installation before adding links. Monitor reports for 48 hours after each launch. Refresh used reviewer codes.

## Hotfix

- [ ] Cut `hotfix/X.Y.Z` from the last release tag. Make only the fix, for a YouTube change or a bug of our own, with no change to permissions, the disclosure, the consent version, the data schema, or any user-visible behaviour beyond the fix. A fix for a YouTube change also updates its fixtures and its watch-list entry.
- [ ] Write `store/release-notes/X.Y.Z.md`, and `store/notes/hotfix/X.Y.Z.md` with one sentence for AMO's reviewers: "Fixes {feature} after a YouTube change to {internal}." or, for a bug of our own, "Fixes {what went wrong} in {feature}." The hotfix reviewer notes start with it.
- [ ] Run the signed-in live check: hotfix scope for a YouTube change, the whole check for a bug of our own. Merge the PR into `main` with the version `X.Y.Z`, and check that the gates pass, `hotfix-freeze` included.
- [ ] Afterwards, comment on the fix's issue ("Firefox users get it within about a day, Chrome users after review"), and merge `main` back into `dev`.

## Bad release

- [ ] For an established release, roll back to the last safe version under a higher patch number. Then submit a higher fixed version. Chrome has no rollback target at first launch.
- [ ] The exception is 2.0.0 on AMO. Its predecessor is 1.4.5, which is inert after the migration, so fix forward through the hotfix lane, and roll back only to stop harm: writes to the wrong account, a request storm, or data loss.
