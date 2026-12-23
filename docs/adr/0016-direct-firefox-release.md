# Release Firefox through the existing listing and hold Chrome for verification

Keep the Firefox listing, extension ID and update channel. Firefox users need the signed 2.0 update in place to retain their settings. A separate development ID lets us test newer builds without giving a public installation a version above the next store release.

Use `dev` for integration. A reviewed merge to `main` can release a higher stable version. Start with 2.0.0, with 1.4.5 as the previous public version. Hold downloads in a draft until a public installation upgrades. Submit Chrome for review during launch and require manual publication after approval and seven documented stable days on public Firefox.

## Considered options

- We planned a public beta with unlisted Firefox builds under the public ID and an unlisted Chrome item. That made Pages an update service and risked stranding installations on a development version. Controlled upgrade rehearsals cover the migration before publication.
- We planned to publish downloads as soon as the workflow tagged a version. Store review can reject that build. A draft preserves the reviewed files without advertising a release that users cannot install.
- We considered publishing Chrome on approval. Approval can arrive before an upgrade problem appears on Firefox. A manual hold lets both stores ship the same fix.

## Consequences

The [release checklist](../../RELEASING.md) separates rehearsal, submission and verification. A GitHub redirect does not preserve a Pages path. Keep the existing repository until the old privacy page and any installed update feed can survive a move. Keep the old Firefox listing address through submission. Change it only after verifying the upgrade and continued access through the old URL.
