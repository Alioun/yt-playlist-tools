# What must change before Perchling can publish under its new name?

Type: research
Status: resolved
Labels: wayfinder:research
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

## Question

Which parts of the [release checklist](../../../RELEASING.md) and [upgrade and release specification](../../rebuild/spec/08-release.md) still apply to the [direct Firefox launch](../map.md#release-direction)? Check repository evidence for the first allowed version, release triggers, signing, migration, beta updates, listings, privacy and support pages, launch checks, and recovery after a failed rollout.

Trace every public dependency on the old repository name. Distinguish GitHub links from Pages addresses built into packages or listed by stores. Check which existing Firefox installations need a working update path and what must stay stable on Chrome.

Report verified prerequisites, contradictory instructions and evidence still needed from outside the repository. Cite paths, tests and safe read-only observations. Keep credentials and reviewer details private. Do not rename anything, change settings, start a release or submit a build.

## Answer

The [release investigation](https://github.com/Alioun/yt-playlist-tools/blob/622001dab3b58eb3de4c2c481057c3fe6b94ff1d/.scratch/feature-health/research/release-evidence.md) checked public listings, both packaged builds, release scripts and store documentation. Signed upgrades and private store settings remain unverified.

### Names and installed updates

Firefox Add-ons lists YouTube Playlist Tools 1.4.5. The proposed repository and listing addresses returned 404. That leaves name availability and old listing redirects unconfirmed. The [Firefox submission](../../../.github/workflows/release.yml#L27) uses the listing slug. Check that the new slug resolves to the same add-on ID before another submission.

GitHub Pages was disabled. Both builds contained the [old privacy link](../../../src/ui/onboarding/copy.ts#L7). Both the old and proposed policy URLs returned 404. GitHub repository redirects exclude Pages. The public release list showed no beta. Check for privately distributed builds that still depend on the old feed.

The [development build process](../../../.github/workflows/ci.yml#L226) can sign Firefox builds with a fourth version part. Regular builds have no custom update URL. A development version such as `2.0.0.1` sorts above `2.0.0` and could strand an installation.

### Publication

The [current main workflow](https://github.com/Alioun/yt-playlist-tools/blob/c5ea78a4b3ff266ac4b8542eb29467d9c8a86265/.github/workflows/release.yml) can submit on manual dispatch. The [development workflow](../../../.github/workflows/release.yml) limits dispatch to checks and builds. Its first-release rule skips 2.0.0 with no tags. The generated policy still names 1.99.1 on stable-only input.

The release candidate still needs evidence for upgrades, signed-in reads, accessibility, performance, disclosures, reviewer access, source rebuilds and store assets. Chrome requires a manual first upload if no item exists. Its first publication has no prior version to restore.
