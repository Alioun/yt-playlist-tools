# What evidence clears each store for publication?

Type: grilling
Status: open
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 08, 09, 13, 14, 15, 18

## Question

Combine the decisions on [Music controls](08-music-controls.md), [Gather across tabs](09-gather-tabs.md), [Windows recovery](13-windows-verification.md), [the rename](14-rename.md) and [direct publication](15-publication.md).

Which checks replace the [beta exit criteria](../../rebuild/spec/08-release.md#82-leaving-the-beta-launch-criteria), and who records the result for each candidate?

Require a fresh install and an in-place Firefox upgrade from the listed 1.4.5 release without a public beta. Test signed development profiles such as 1.5.0.277 separately, including profiles that have already migrated. Cover retained settings, shortcuts, account separation, consent, declined access and interrupted migration. Verify the policy opens from both packaged builds and covers the actual release.

Include the Windows recovery checks, both sites' feature and diagnostics cases, the verified Music episodes and [playlist choice recovery](18-picker-recovery.md). Review the existing requirements for naming clearance, privacy, signing, store materials, accessibility, performance and signed-in testing. Distinguish missing evidence from a passing check.

Define what stops Firefox publication, what starts or resets the seven stable days and what blocks Chrome even after approval. Include the [2.0 recovery procedure](../../../RELEASING.md) for a migration that makes the old version unusable. Specify how to confirm each store serves the intended version and existing Firefox users receive the update.
