# How can the repository and Firefox listing move without breaking links?

Type: grilling
Status: resolved
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 11

## Question

Start with the [release dependencies](11-release-evidence.md).

What order keeps updates and public links working through both [name changes](../map.md#release-direction)?

Verify the availability of `Alioun/perchling` and the preferred Firefox slug `perchling`. Establish what the existing Firefox listing permits and what happens to its old URL. Keep the same listing, reviews, installed add-on ID and update channel. Define the fallback if a name is taken or a redirect fails.

Inventory old GitHub, Pages and Firefox Add-ons links before either move. Test old and new addresses for support, issue forms, releases, privacy, onboarding and any installed update feed. Account for the [Pages update URL](https://github.com/Alioun/yt-playlist-tools/blob/d49a93e9c76385e61a2e3ced964401ac81887f01/docs/adr/0011-betas-from-github-pages.md) independently of GitHub repository redirects.

Specify how to verify deployments, store metadata and packaged URLs before and after each move. Preserve the [legacy database name](../../../src/background/store/legacy-startup.ts) for migration. Include a way to restore broken links and replace superseded decisions.

## Answer

Firefox 2.0 can ship as **Perchling for YouTube™** at the existing addresses. Broken privacy links or an unverified update path block publication. An unavailable name delays only that move.

### What the checks established

At planning time, GitHub reported Pages disabled and no releases. The [requested repository](https://github.com/Alioun/perchling) and both proposed Firefox addresses returned 404 through the respective APIs. The homepage, privacy page and update feed returned 404 under both Pages paths. None of these results reserves a name or rules out privately distributed builds.

Mozilla returned the same 1.4.5 listing by [current address](https://addons.mozilla.org/api/v5/addons/addon/youtube-playlist-tools/) and [add-on ID](https://addons.mozilla.org/api/v5/addons/addon/%7Bcc70cd21-2cc6-444b-bd89-496909346091%7D/). The public web pages showed a client challenge. Mozilla's [edit form](https://github.com/mozilla/addons-server/blob/e851cd7b00d367a78300872e0baa430e29aadb36/src/olympia/devhub/forms.py#L129-L130) checks the address separately, and [reserved names can fail validation](https://github.com/mozilla/addons-server/blob/e851cd7b00d367a78300872e0baa430e29aadb36/src/olympia/addons/serializers.py#L1308-L1319). Availability, permission to edit this listing and forwarding of old links remain unconfirmed.

### Order of changes

1. **Restore the old links first.** Save the current listing, release settings, deployed content and link results. Confirm edit access to the existing listing in Mozilla's Developer Hub. Check the effective workflow on `main` before deploying. Use a reviewed [Pages deployment](../../../.github/workflows/pages.yml) that cannot tag or submit a release. Restore [the old privacy page](https://alioun.github.io/yt-playlist-tools/privacy/) with accurate coverage and effective dates for existing installations and the candidate. Verify it from the [onboarding link](../../../src/ui/onboarding/copy.ts#L7) in an installed build.
2. **Account for installed updates.** Check distribution records and installed manifests for the [old feed](https://alioun.github.io/yt-playlist-tools/beta/updates.json). Only [beta mode](../../../build/manifest.ts#L40-L47) adds it. Prove no such builds were distributed or demonstrate an in-place update from that exact HTTPS address on a copy of an affected profile. Until one of those checks passes, hold publication.
3. **Move GitHub before the final candidate if safe.** Confirm the exact name `Alioun/perchling` in GitHub's rename settings. [Repository redirects exclude Pages](https://docs.github.com/en/repositories/creating-and-managing-repositories/renaming-a-repository). Require a tested way to serve the old policy and any required feed independently of the project site. If the name or link continuity is uncertain, keep `Alioun/yt-playlist-tools` and its working URLs. Otherwise rename the existing repository, update remotes and deploy the site under [the new Pages path](https://alioun.github.io/perchling/). Never reuse the old repository name. That would cancel GitHub's redirects.
4. **Build against verified addresses.** Verify the site and repository links before cutting the final candidate. Build and install both packages with the confirmed links. Keep the Firefox address `youtube-playlist-tools` through submission. Coordinate the listing name with the public 2.0 release and keep "Formerly YouTube Playlist Tools" through 2.x.
5. **Move the Firefox address last.** First verify that an existing 1.4.5 installation receives listed 2.0 in place. Require confirmation from Mozilla that the old link will still work. Try `perchling`, then `perchling-for-youtube` if the short name is unavailable. Keep `youtube-playlist-tools` if neither works safely. Never create another listing. Pause submissions during the move and verify the new address against the original ID before resuming.

For any installed feed, require a higher compatible signed version with the same ID and a verified hash. Verify the [return to Mozilla updates](https://extensionworkshop.com/documentation/publish/distribute-pre-release-versions/) without a custom URL. Protect the old feed from replacement by an empty site build while installations depend on it. With no feed users, omit the beta hand-off. Test listed and signed dev builds separately under the [direct release plan](15-publication.md).

### Checks before and after each move

Use the [link inventory](https://github.com/Alioun/yt-playlist-tools/blob/622001dab3b58eb3de4c2c481057c3fe6b94ff1d/.scratch/feature-health/research/release-evidence.md#where-the-old-names-matter). Record each old and proposed URL, expected content, final destination and result. Treat a login prompt, client challenge or missing test as unverified. Mark unused proposed addresses separately. Repeat after each deployment and after any restoration.

| Area | Verify |
|---|---|
| GitHub | Check the clone remote, README, badge, CI, source archives, legacy guide, release index and available downloads. Open the issue chooser, known-problem filter and [three report forms](../../../src/ui/settings/report.ts#L5-L23) while signed in. Verify the template, labels and prefilled values without submitting. |
| Pages and stores | Check both active and legacy paths for the homepage, policy, history, contact, support and any required update files. Inspect the deployed content, [site generator](../../../scripts/build-site.ts), [store fields](../../../store/listing/README.md#L24-L26), [Chrome privacy answer](../../../store/cws-dashboard.md#L59) and listing copy. Verify the active Pages deployment came from the intended commit. |
| Packages | Open onboarding, Settings and support links in both browsers. Compare both manifests against the [independent check](../../../scripts/check-manifest.ts). Keep the Firefox ID `{cc70cd21-2cc6-444b-bd89-496909346091}` and the existing update channel. Preserve the literal database name `yt-playlist-tools` in [migration](../../../src/background/store/legacy-startup.ts#L76) and [Clear all](../../../src/background/store/store-lifecycle.ts#L13). |
| Firefox Add-ons | Try old and new listing links with and without a locale. Verify the same listing, reviews, version history, install link and update receipt. Check the active address and ID through Mozilla's API. Align [`AMO_SLUG`](../../../.github/workflows/release.yml#L27), the [listed upload](../../../.github/workflows/release.yml#L306), manual submission example, [reviewer notes](../../../store/notes/reviewer-full.md#L8), README and homepage with the verified address. Keep the braced ID for status, sources and signing. |

### If a check fails

Stop the affected move and pending submissions. Restore the last working content, workflow settings and links. If repository redirects fail, reverse the rename when safe and verify both paths again. If Mozilla stops serving the old link, restore the previous address and submission target. If restoration fails, seek help from the host and keep submissions paused until the checks pass. Preserve the installed add-on and its data throughout.

When implementing the move, replace the fixed repository and address rules in the [naming decision](../../../docs/adr/0013-named-perchling-for-youtube.md) and the [Pages decision](https://github.com/Alioun/yt-playlist-tools/blob/d49a93e9c76385e61a2e3ced964401ac81887f01/docs/adr/0011-betas-from-github-pages.md). Update the release specification, checklist, setup commands and tests together. Keep the [publication decision](15-publication.md) responsible for version and submission triggers.
