# Where can one failure disable unrelated work?

Type: research
Status: resolved
Labels: wayfinder:research
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

## Question

Across all features on both sites, which failures can stop work beyond the item, action, or tab that failed?

Trace the [feature dependencies](../../../src/shared/features/registry.ts), [active signals](../../../src/background/store/monitor-session.ts), [status calculation](../../../src/background/monitor/derive.ts), and the code that acts on status. Include settings that change which actions are available. Distinguish failures of one item from missing page controls, shared services, and account checks.

For each case, identify what remains usable, which evidence clears the failure, and whether status prevents Perchling from observing that evidence. Check what happens when another tab works or a late failure arrives after a success. Cite existing tests and gaps.

## Answer

The [review of each feature](https://github.com/Alioun/yt-playlist-tools/blob/bc493b1a6ede73025d0d336eeb712bef90095a3a/.scratch/feature-health/research/failure-scope.md) found that one unreadable YouTube card can stop the Queue button or Card menu. Like both Music features, these handlers can skip the next item before reading it. Other features, including Auto-add, can still try again.

Music can overlook the picker key and player-bar Save when it counts available actions. Gather can block a destination because of a failure in another tab. Both cases need a decision about which work still depends on the failed job.

For an ordinary job failure, success in the same tab clears active evidence and preserves history. Success in a different tab leaves the first tab unchanged. A late failure can restore a stale warning. Music membership already checks when the read occurred.
