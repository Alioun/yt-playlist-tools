# How Add to queue works

[Development](README.md)

This follow-up to 2.0 adds two independent choices. The queue button sends a video to a playing YouTube queue. Saving an unfinished queue on this device requires separate consent.

## Pick the destination

The [queue coordinator](../../src/background/playing-queue.ts) checks the source tab and the candidate players. It prefers a single verified playing queue in the same account, browsing mode and container. A paused queue needs a choice. If another possible player stays silent, the user must confirm a verified destination.

A playing video can start a queue only on a [supported watch page](../../src/page/gateway/playing-queue.ts). The current check accepts signed-out, local playback of a regular video. It excludes playlists, ads, casting, Shorts and live streams. **Add to queue in this tab** keeps the original local action.

The optional browser menu uses only the [clicked YouTube link](../../src/shared/rules/playing-queue.ts). It ignores the timestamp and playlist. It rejects ambiguous IDs, redirects and Music links. The popup handles account selection, queue choices and Undo for the source tab.

Before sending, Perchling checks the destination again. A duplicate or incomplete list needs confirmation. If the reply is lost, a new copy proves presence alone. The extension offers Undo only for a new entry it can identify as its own and verify has never started playing.

## Save and check a paused queue

After opt-in, [playback checkpoints](../../src/site/core/queue-checkpoints.ts) record progress on playback events about ten seconds apart, on pause and after a seek. The [local save](../../src/background/queue-restore/saves.ts) keeps the order, current occurrence and time. A second copy of the same video can be the current entry. A partial read leaves the last complete copy available for review.

Private queues never qualify. Signed-out queues require another opt-in. Saves expire seven days after the last viewing or edit. Reopening the browser does not renew them. **Forget** removes one save. Disabling saving clears all saved queues on this device.

On startup the [browser adapter](../../src/background/queue-restore/live.ts) checks the last watched queue. It waits for unloaded tabs and checks the account, container, list, order, current entry and pause state twice. It leaves newer activity alone. The popup shows the saved order and position for manual recovery.

If the browser reopened the same watch page paused at zero, the [seek handler](../../src/site/core/queue-seek.ts) can restore the saved position once. It requires an untouched player and a reachable time. It checks the time and pause state afterward. Popup checks never seek. Perchling leaves a missing queue for manual recovery because creating one can start playback.

## Verify the behavior

The [installed browser check](../../tools/fixtures/installed-queue/README.md) uses local pages in Firefox and Chromium. It verifies cross-tab selection, saving in open tabs and erasure. The [media check](../../tools/fixtures/queue-seek/check-browser.mjs) verifies that restoring a position keeps a real video paused. Neither check demonstrates native session restoration or playback continuity on live YouTube.
