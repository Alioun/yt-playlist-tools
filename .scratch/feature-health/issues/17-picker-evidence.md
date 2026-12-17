# Why can Music report a saved song and a rejected playlist choice?

Type: research
Status: resolved
Labels: wayfinder:research
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

## Question

The user reports intermittent trouble in the YouTube Music playlist picker. The same row says the song was saved and "This choice wasn't accepted. Refresh playlists and try again." It shows an empty checkbox, a pin, Undo and Try again. The screenshot does not establish which choice the user made or what persisted.

Which paths produce that combination in the [playlist row](../../../src/ui/picker/PlaylistRow.svelte#L29-L37)? Trace the song save and the [playlist choice](../../../src/site/popovers/source.ts) separately through the background and store. Distinguish choosing a quick-save playlist, assigning a shortcut, pinning and a one-off save.

Reproduce the sequence offline with a fresh account setup and an existing setup. Compare a stale view, another tab changing the choice, an unavailable reply and a rejected write. Check which states Refresh, Try again, Undo and reopening the picker actually change. Include private windows and account changes. Identify which failures also affect YouTube.

Separate demonstrated failures from possible causes. Use synthetic data only. Keep playlist names, screenshots, identifiers and account information out of the report. Never send live writes.

## Answer

The [offline picker investigation](https://github.com/Alioun/yt-playlist-tools/blob/0153ee9811cc3850e5d83beb3c33c5f94ae89b7c/.scratch/feature-health/research/picker-evidence.md) reproduced the row on both sites. The song can be in the playlist and the intended quick-save destination can already be set when Perchling says the choice failed.

1. Open the first quick-save chooser with no destination. Pick a playlist that lacks the item and pin it. Pinning sets the site's quick-save destination and leaves the item alone.
2. Select the same row. The site accepts one add. Perchling asks to store the destination again. The [store returns `unchanged`](../../../src/background/store/accounts.ts#L115-L126). The [background treats that as unconfirmed](../../../src/background/router/first-run-results.ts#L72-L100) and the [picker reports rejection](../../../src/site/popovers/source.ts#L21-L24).
3. Refresh and try again. Refresh leaves the expected settings unchanged. Try again repeats only the choice and still fails. Undo removes the new entry and leaves the destination set.

The [checkbox](../../../src/shared/picker/model.svelte.ts#L623-L647) shows the destination when choosing one and membership when saving once. A one-off save sets no destination. A shortcut choice sets the shortcut's playlist. The pin still controls quick-save in either picker. In a private window, a save can succeed while Perchling skips the choice and disables pinning.

A stale choice after another tab's edit, a rejected settings write and a lost reply can produce the same error. A lost reply can leave the destination set. Reopening with current settings showed the stored choice. Losing the add reply instead stopped the choice request. A fresh add alone did not make setup stale.

The investigation used 53 synthetic cases and 159 existing tests. The screenshot does not establish whether the user pinned the playlist or which changes persisted. Hover and focus can also [show a pin](../../../src/ui/picker/PlaylistRow.svelte#L145-L156).
