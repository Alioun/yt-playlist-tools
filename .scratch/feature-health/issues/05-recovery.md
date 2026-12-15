# What proves a feature works again?

Type: grilling
Status: open
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 04

## Question

How can Perchling observe recovery when the warning itself stops the next button or shortcut from trying?

In the Music example, [button discovery](../../../src/site/features/music-actions/feature.ts) and [shortcut handling](../../../src/site/kit/music/quick.ts) can stop before either reads a healthy item. A successful item read clears the active failure. Successful checks of other jobs leave it in place.

For each [change in feature status](04-feature-status.md), decide what a later success, navigation, reload, or result from another tab proves. Include late reports, stale warnings, and the difference between active status and diagnostic history. Specify a recovery test for each case without replaying a user action.
