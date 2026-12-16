# How can the repository and Firefox listing move without breaking links?

Type: grilling
Status: open
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 11

## Question

Start with the [release dependencies](11-release-evidence.md).

What order keeps updates and public links working through both [name changes](../map.md#release-direction)?

Verify the availability of `Alioun/perchling` and the preferred Firefox slug `perchling`. Establish what the existing Firefox listing permits and what happens to its old URL. Keep the same listing, reviews, installed add-on ID and update channel. Define the fallback if a name is taken or a redirect fails.

Inventory old GitHub, Pages and Firefox Add-ons links before either move. Test old and new addresses for support, issue forms, releases, privacy, onboarding and any installed update feed. Account for the [Pages update URL](../../../docs/adr/0011-betas-from-github-pages.md) independently of GitHub repository redirects.

Specify how to verify deployments, store metadata and packaged URLs before and after each move. Preserve the [legacy database name](../../../src/background/store/legacy-startup.ts) for migration. Include a way to restore broken links and replace superseded decisions.
