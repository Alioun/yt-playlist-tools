# What evidence clears each store for publication?

Type: grilling
Status: resolved
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 08, 09, 13, 14, 15, 18, 19

## Question

Combine the decisions on [Music controls](08-music-controls.md), [Gather across tabs](09-gather-tabs.md), [Windows recovery](13-windows-verification.md), [the rename](14-rename.md) and [direct publication](15-publication.md).

Which checks replace the [beta exit criteria](../../rebuild/spec/08-release.md#82-leaving-the-beta-launch-criteria), and who records the result for each candidate?

Require a fresh install and an in-place Firefox upgrade from the listed 1.4.5 release without a public beta. Test signed development profiles such as 1.5.0.277 separately, including profiles that have already migrated. Cover retained settings, shortcuts, account separation, consent, declined access and interrupted migration. Verify the policy opens from both packaged builds and covers the actual release.

Include the Windows recovery checks, both sites' feature and diagnostics cases, the verified Music episodes and [playlist choice recovery](18-picker-recovery.md). Review the existing requirements for naming clearance, privacy, signing, store materials, accessibility, performance and signed-in testing. Distinguish missing evidence from a passing check.

Verify [Music card clicks](19-music-card-navigation.md) against the [quick action isolation rule](../../rebuild/spec/03-youtube-music.md#L166) on Firefox for Windows.

- Click **Play next**, **Add to queue** and each other Perchling button the card offers. Verify one action on the intended item per click.
- Repeat both queue actions with an empty queue and with music playing. Compare the matching shortcuts. Distinguish playback starting from the browser leaving the page.
- For actions that should keep the page open, any attempt to leave or reload fails the check, even if choosing **Stay on Page** lets the action finish. Keep the browser's warning for genuine departures intact.
- For actions that open a destination, verify that only the requested destination opens. Check YouTube Music's own Play button and the card link separately. Both must still work.

Define what stops Firefox publication, what starts or resets the seven stable days and what blocks Chrome even after approval. Include the [2.0 recovery procedure](../../../RELEASING.md) for a migration that makes the old version unusable. Specify how to confirm each store serves the intended version and existing Firefox users receive the update.

## Answer

These requirements replace the [beta exit criteria](../../rebuild/spec/08-release.md#82-leaving-the-beta-launch-criteria) for 2.0.0. Follow the [direct publication order](15-publication.md#publish-and-recover). The [offline check](15-publication.md#question) still returns `release=false` for the first 2.0.0 push without a beta. The release workflow must pass the [direct launch tests](15-publication.md#prove-what-runs) before submission.

The user waived the professional trademark search on 2026-12-25 ([naming decision](../../../docs/adr/0013-named-perchling-for-youtube.md#consequences)).

### Who records the evidence

The release tester records the version, commit and hashes of both store packages. For each check, record when and where it ran, the result, supporting evidence and any open problem. Use separate controlled accounts to test isolation and signed-in use on both sites in both browsers. No outside testers are required. Keep the record local under the [Windows privacy rules](13-windows-verification.md#evidence-and-publication). Commit only the redacted [live-check record](../../rebuild/spec/07-quality.md#756-the-signed-in-live-check-and-the-live-check-build) required for release.

Mark each required check **pass**, **fail**, **inconclusive** or **not run**. Only a current pass clears it, apart from two exceptions for 2.0.0: the [Music card clicks](#music-card-clicks) and the [accepted Windows miss](13-windows-verification.md#accepted-miss-in-200). If evidence is unclear, missing or expired, repeat the affected check on the same candidate. Preserve every confirmed failure. Apart from that Windows miss, it blocks the build even if a later run passes. Repeat the full checks in both browsers on a replacement.

### Before the merge to main

Require every row to pass on the same candidate before submitting Firefox, apart from those exceptions. Submit the matching Chrome package for review during the Firefox launch with manual publication selected.

| Area | Required evidence |
|---|---|
| Windows recovery | Pass all 56 [native Windows cycles](13-windows-verification.md) in a Windows virtual machine and the separate forced cases. Both the button and shortcut must work within five seconds in both browsers. Opening the popup to rescue an ordinary cycle fails it. For 2.0.0, one cycle has an [accepted miss](13-windows-verification.md#accepted-miss-in-200). |
| Features and diagnostics | The acceptance cases for [feature status](04-feature-status.md#acceptance-cases), [recovery](05-recovery.md#acceptance-cases), [untested reads](06-untested-reads.md#acceptance-cases), [Music controls](08-music-controls.md#acceptance-cases), [Gather](09-gather-tabs.md#acceptance-cases), [Music episodes](03-music-recognition.md#acceptance-cases) and [playlist choice recovery](18-picker-recovery.md#acceptance-cases) on each applicable site in both browsers. Copy a diagnostics report from each combination and read it with `bun run diagnose`. It must separate untested reads from successful ones. |
| Music card clicks | The checks in the next section, with its exception for 2.0.0. |
| Upgrades | The checks in the upgrade section below. |
| Signed-in checks | A live-check record for this version that covers both browsers with no failures and is dated within seven days of the release run, as [Q-CI-9](../../rebuild/spec/07-quality.md#773-release-gates-summary) requires. Complete the [signed-in route table](../../rebuild/issues/25-live-checks.md). Where duplicate rejection is unproven, verify that [picker saves](18-picker-recovery.md#lost-replies-and-failed-writes) require confirmed absence. |
| Accessibility | The automated checks of [Q-TEST-20](../../rebuild/spec/07-quality.md#725-layer-4-real-browser) and the manual screen-reader pass of the popup and settings. The [pass for 2.0.0](31-screen-reader-results.md#the-pass-for-200) found faults that leave each control it operated usable, so they wait until after the release. |
| Timing and cost | Meet the [Chromium budgets](../../rebuild/spec/07-quality.md#767-enforcement) at 1× and 4× on the reference machine. Record Firefox timings for information except for the Windows deadline. Check [running costs](../../rebuild/spec/07-quality.md#768-running-cost) in both browsers. For 2.0.0, the channel-grid tab in Chrome has a [memory exception](23-grid-tab-memory.md), and so do [the tabs in Firefox](30-firefox-tab-memory.md). |
| Links | Verify the [old privacy and update paths](14-rename.md#order-of-changes) even if the addresses stay put. |
| Privacy | Open the policy from both installed packages. Check effective dates for existing installations, test builds and this release. Match consent, policy, dashboard answers and manifests to actual data handling, including cookies. Firefox declares no collection unless the [reviewer fallback](../../rebuild/spec/08-release.md#13-if-an-amo-reviewer-objects) applies. |
| Release files | Pass the [signing and source rebuild rehearsal](15-publication.md#rehearse-without-submitting) and [release checks](../../rebuild/spec/07-quality.md#773-release-gates-summary) on the exact store packages. Keep live-check recording code out of both. |
| Store materials | Finalize the README, [listings](../../rebuild/spec/08-release.md#9-store-listings), screenshots, privacy answers and [reviewer materials](../../rebuild/spec/08-release.md#12-amo). Verify private reviewer access. |
| Monitoring | Require a green static watch. Require the browser watch to pass each check it can run. If a [bot check or consent page](../../rebuild/spec/07-quality.md#L452) blocks a browser check, require equivalent direct proof on this candidate by rerun or manual test. This replaces the inconclusive exception in [the release checks](../../rebuild/spec/07-quality.md#773-release-gates-summary). |

### Music card clicks

On Firefox for Windows, run each [Music card check](#question) in the question against the [isolation rule](../../rebuild/spec/03-youtube-music.md#L166). Each bullet is a pass condition. Record whether each click acted once on the intended item and whether the browser tried to leave or reload. The [card evidence](19-music-card-navigation.md) leaves the Firefox cause unconfirmed, so a simulated test cannot replace this run.

For 2.0.0 only, clicks on Perchling's own card buttons while music plays on Firefox for Windows need no pass. The user accepted on 2026-12-29 that they stay untested. Record them as **inconclusive**, never as a pass. The same clicks with an empty queue, YouTube Music's own Play button, the card link and the browser's own question before it leaves a playing page still need a pass. A confirmed failure of these clicks still blocks the build.

### Upgrades

Require fresh installs in both browsers. Adapt the [upgrade matrix](../../rebuild/spec/08-release.md#17-upgrade-test-matrix) as follows, replacing the beta handoff with controlled updates.

- **Firefox.** Rehearse an in-place 1.4.5 update to the candidate under the same ID on the matrix browsers. Cover untouched and configured profiles, retained settings, shortcuts, deleted credentials, account ownership, missing or revoked access and disabled add-ons. Interrupt migration and restart. Check that it finishes exactly once and preserves the right data. Verify that **Not now** keeps the extension inactive and **Agree** enables only permitted actions.
- **Development profiles.** Upgrade earlier signed installs such as 1.5.0.277 separately. Verify settings and shortcut targets stay with the right account, declined access stays blocked and interrupted migration resumes without repeating completed work. On already migrated profiles, preserve newer choices. Check [isolation of the new development add-on](15-publication.md#separate-development-builds-before-the-version-bump) in both directions.
- **Interim choices.** While conversion is off, verify that earlier choices stay intact and inactive. Only profiles with retained choices should show the [Settings row](../../rebuild/spec/05-ui.md#L325) with **Restore** and **Discard** disabled. If conversion is enabled, verify the [interim storage rules](../../rebuild/spec/08-release.md#212-interim-session-access-storage), including proof of ownership and fresh consent before converted choices activate.
- **Open tabs.** Run the 1.4.5 handover in Firefox only. Rehearse a 2.x update in both browsers with both sites open. Verify consent, progress and working controls in open and fresh tabs without duplicate handlers.
- **Emergency rehearsal.** The rollback drill is now mandatory. Use disposable profiles and simulated stores. After migration, serve 1.4.5's files under a higher patch number. Verify they stay inert. Then install a fixed build with a still higher number and verify that it preserves migrated data.

### What stops publication

Hold either store for evidence missing at that stage, a failed check other than the [accepted Windows miss in 2.0.0](13-windows-verification.md#accepted-miss-in-200), an open `blocker` or [uncertain store state](15-publication.md#publish-and-recover). Investigate credible reports of safety, privacy, upgrade, wrong-target or major feature failures immediately. Hold publication even if all checks passed. Track minor issues that leave the intended task usable.

### Verify public Firefox

Check the existing listing ID, intended version and signed file against the recorded build. Verify a fresh install and require a real listed 1.4.5 installation to receive the signed public update in place and migrate successfully. Record when both checks have passed. Only then publish the GitHub draft and verify its downloads and links. Watch issues and reviews for the first 48 hours after each store launch.

### Seven stable days

Start the count at that recorded time. Run the signed-in checks on both sites in both browsers when the seven days begin and again when they end. Each day, review new issues, store reviews and the automated checks. Set no quota of users or installs.

- A day counts only when its review is recorded.
- Hold Chrome for an unreviewed day or a credible serious incident. Keep documented days if the tester fills the gap or rules out the report.
- Confirmed instability restarts seven clean days after it ends. A gap that cannot be verified restarts them too.
- For a Firefox fix, [replace the pending Chrome submission](15-publication.md#publish-and-recover). Restart all seven days once the public Firefox replacement and its in-place update are verified.

### Before Chrome publication

Require seven documented stable days and current approval for the matching Chrome ZIP. Before manual publication, even after a late approval, recheck the package, signed-in use on both sites in both browsers, public links, the policy, monitoring and open reports. After publication, verify the live item ID, version, fresh install and links before advertising Chrome.

### If 2.0.0 causes harm

Fix forward through the hotfix lane under the [2.0 recovery procedure](../../../RELEASING.md#bad-release), because 1.4.5 is inert after the migration. Use the rehearsed Firefox rollback only to stop harm such as wrong-account writes, a request storm or data loss. Chrome's first publication has no earlier version, so the [rollback to a beta](../../rebuild/spec/08-release.md#83-rollback-and-fix-forward) no longer applies. If Chrome is already public, contain the harm and submit a higher fixed version.
