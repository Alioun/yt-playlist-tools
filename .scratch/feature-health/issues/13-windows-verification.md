# What proves that controls recover on Firefox for Windows?

Type: grilling
Status: open
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 12

## Question

Use the [control recovery plan](12-restore-controls.md) to choose which cases to reproduce.

What evidence must a candidate provide when Windows lock and unlock does not reproduce the fault every time?

Start with eligible controls on YouTube and YouTube Music in a signed-in Firefox profile. Record a working baseline. Lock and unlock Windows repeatedly with the tab foregrounded and in the background. Include sleep and resume separately. Check the original tab before touching it, then after focus, navigation, refresh and opening a new tab. Record a full restart as a comparison only.

Define the time allowed for controls and keyboard handling to return without a manual refresh or restart. Verify one response per fresh input with safe test doubles for writes. Confirm that recovery itself changes no queue, playlist or playback state. Test disabled features, revoked access, account changes and private windows.

Pair the native Windows run with repeatable tests that force each failure, including one that survives a reload. Include a Chromium regression check. Specify which redacted observations to keep, how to report an inconclusive run and what blocks publication.
