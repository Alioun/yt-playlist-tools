# How should the first public release work without a beta?

Type: grilling
Status: resolved
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 11

## Question

Use the [release evidence](11-release-evidence.md) to identify assumptions that depend on the first beta.

Before any version bump, how should Perchling prevent development signing from issuing a version above the public release? Determine how to verify the workflow on the target branch before treating a manual run as a rehearsal.

How should the [first-release check](../../../scripts/release-meta.sh) and [release workflow](../../../.github/workflows/release.yml) accept 2.0.0 directly while still rejecting 1.5.0, accidental releases and downgrades?

The offline check below currently reports `release=false`. The future [release tests](../../../scripts/release-meta.test.sh) should expect `release=true`, `channel=stable`, `kind=major` and `previous=1.4.5` for the first 2.0.0 push to `main`. Publication stays off on `dev` and automatic Chrome submission stays off at launch.

```sh
bash scripts/release-meta.sh --version 2.0.0 --tags "" --event push --ref refs/heads/main
```

Specify a rehearsal that stops before submission. Cover Firefox signing for the existing listing, reviewer material, source archives, release notes, privacy dates and Pages output without a beta feed entry. Include tests for skipped, repeated and failed submissions.

Establish how to create or reuse the Chrome Web Store item, submit it for review and hold publication until Firefox has been stable for seven days. Cover a Firefox fix during review. Decide which [checklist](../../../RELEASING.md), tests, store copy and release decisions must change before the release workflow runs.

## Answer

Ship 2.0.0 directly on the existing Firefox Add-ons listing. Submit Chrome for review during the Firefox launch and hold publication. Keep the GitHub release in draft until Firefox users can install the public update. These are requirements for the [release workflow](../../../.github/workflows/release.yml). The current script still skips the first 2.0.0 push.

### Separate development builds before the version bump

The [development signing job](../../../.github/workflows/ci.yml#L226-L265) uses the public Firefox ID. Bumping the package version would let it sign a version such as `2.0.0.1` that outranks 2.0.0. Keep signed builds available under a distinct, permanent development ID on Mozilla's unlisted channel. Give them a recognizable development name, separate settings and fresh consent. Use a separate test profile so only one copy handles a page.

Before bumping `dev`, verify the development ID in the manifest, signing request, version lookup, source upload and downloaded signed package. Reject a missing, shared or swapped ID before uploading. Check that installing and updating the development add-on leaves the public installation and its data alone. Test the reverse too. Keep the [public identity and update path](14-rename.md#order-of-changes) for 1.4.5 and earlier same-ID development installs such as 1.5.0.277. Prove each upgrade separately, including already migrated profiles.

### Prove what runs

The [older workflow on main](https://github.com/Alioun/yt-playlist-tools/blob/c5ea78a4b3ff266ac4b8542eb29467d9c8a86265/.github/workflows/release.yml) can submit on manual dispatch. Inspect the target revision before running it. First land the reviewed workflow on `main` at 1.5.0 with store submissions off. Verify the effective triggers, protected environments, branch rules, store switches and independent [Pages deployment](../../../.github/workflows/pages.yml).

Replace the beta-first expectations and sample tag histories in the [release tests](../../../scripts/release-meta.test.sh). Use stable versions for numeric ordering and patch tests. Exercise these cases and the workflow conditions with simulated stores.

| Input | Required result |
|---|---|
| First push of 2.0.0 to `main`, no release tags | Return `release=true`, `channel=stable`, `kind=major`, `previous=1.4.5`. Keep automatic Chrome submission off even when `cws=true`. |
| Push to `dev` or manual rehearsal | Allow builds and checks. Create no release tag, store submission or public deployment through the release workflow. |
| 1.5.0, retired 1.99.x versions, any other first version or a repeated release | Publish nothing. Never create a beta tag to get past the first-release check. |
| Malformed version, component above 65535, downgrade, failed tag lookup or unexpected release tag | Stop and reconcile the version and remote history before proceeding. A stray tag must not authorize a release. |

### Rehearse without submitting

Run the verified build-only workflow on the 2.0.0 candidate. Run [strict metadata validation](../../../scripts/amo-metadata.ts) separately with the stable, major and previous values above. Check the [release notes](../../../store/release-notes/2.0.0.md), both store ZIPs and their [exact manifests](../../../scripts/check-manifest.ts). Rebuild Firefox from the candidate source archive and [compare the output](../../../scripts/check-source-rebuild.mjs) on every architecture the [review instructions](../../../SOURCE_CODE_REVIEW.md) claim. Correct unsupported instructions.

Check the listing ID, listed signing channel, version availability and private reviewer access. The workflow currently skips its reviewer checks. Verify the private handoff and reject missing instructions or unfilled fields. Keep credentials out of artifacts and logs.

Preview the site with no beta releases. Use an explicit policy date covering the first distribution and any existing test users. Verify both packaged privacy links. Publish no beta invitation or new beta feed entry. Protect any [feed existing installations need](14-rename.md#order-of-changes). Test that a Pages rebuild during review keeps the current public version visible.

### Publish and recover

1. Require the [launch checks](16-launch-checks.md), including [Windows recovery](13-windows-verification.md). Check pending drafts and submissions even if no tag exists yet. Before merging the verified version into `main`, set and verify `PUBLISH_AMO=true` and `PUBLISH_CWS=false`. The merge push starts the release.
2. Match the release artifacts against the rehearsed files and record the commit, version and hashes. Reserve that version for one commit and keep the GitHub notes and downloads in a draft. Submit the checked Firefox package, matching sources and reviewer material to the existing listing. Verify the signed package against the build.
3. In parallel, check the Chrome publisher, registration, contact and existing items. Reuse the intended item or create it once in the dashboard. Upload the matching Chrome ZIP, complete the [listing](../../../store/listing/README.md), [privacy answers](../../../store/cws-dashboard.md) and test instructions. Select Public visibility and manual publication after approval. Verify the hold before submitting. Keep `PUBLISH_CWS=false` through launch and Firefox patches because the [patch job](../../../.github/workflows/release.yml#L479-L480) publishes on approval.
4. When the public Firefox listing serves the intended ID and version and an existing profile receives the update, record the time, publish the matching GitHub release and verify the site and download links.
5. Require approval for the matching Chrome package and seven stable days since the verified public Firefox update. A Firefox fix retires the earlier Chrome submission. Cancel its review or staged publication, submit the matching higher version on the same item and restart all seven days when the public Firefox replacement is verified. Renew expired approval. After manual publication, verify the live item ID, version, fresh install and links before advertising Chrome.

Test a skipped job, interrupted upload, missing sources, rejection, mismatched channel, duplicate run and lost response. Inspect the store before retrying. [Version presence](../../../scripts/amo-version.ts#L51-L73) alone proves neither matching files nor approval. Reuse a matching submission, attach only missing sources and retry failed jobs on the original run. If a job was skipped or the run is gone, use the retained verified files after confirming what is missing. Hold on any conflict or unknown result. A new run can skip an existing tag. Never replace a tag or upload blindly.

### Update before launch

When the workflow changes, replace the [Pages beta decision](https://github.com/Alioun/yt-playlist-tools/blob/d49a93e9c76385e61a2e3ced964401ac81887f01/docs/adr/0011-betas-from-github-pages.md) and [version bump decision](https://github.com/Alioun/yt-playlist-tools/blob/d49a93e9c76385e61a2e3ced964401ac81887f01/docs/adr/0014-dev-integrates-main-releases-on-a-version-bump.md) with a new release decision. Coordinate the [naming decision](../../../docs/adr/0013-named-perchling-for-youtube.md) with the [rename plan](14-rename.md). Record the old approaches under Considered options and remove superseded decisions.

Replace the beta steps in the [checklist](../../../RELEASING.md), [release guide](../../../docs/development/releasing.md), [development install guide](../../../docs/development/testing-and-ci.md#installing-a-dev-build) and [release specification](../../rebuild/spec/08-release.md). Align store copy, README, Pages and privacy text. Run the revised release tests and check the [site generator](../../../tests/release/build-site.test.ts), [store metadata](../../../tests/release/amo-metadata.test.ts) and [manifests](../../../tests/scripts/check-manifest.test.ts) against this sequence. Keep the [launch checks](16-launch-checks.md) responsible for the evidence and incident rules.
