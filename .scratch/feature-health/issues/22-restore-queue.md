# How should YouTube restore a queue when the browser reopens?

Type: grilling
Status: resolved
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 20

## Question

After the user closes and reopens the browser, restore the YouTube queue automatically in order. Return to the same occurrence of the video at the saved playback position. Reuse the browser's restored tab when possible and wait for the user to press Play.

Use the [queue evidence](20-youtube-queue-evidence.md) to decide how Perchling should handle a late or missing restored tab, several saved queues or a newer queue already playing. Distinguish closing the browser from clearing or finishing a queue. What should happen after a crash, an incomplete save or an unavailable video?

What must the user agree to before Perchling saves viewing activity? Specify the minimum local data, when to update or delete it, and how to handle signed-out use, changed accounts, private windows and Clear all data.

Define tests in both browsers for duplicate videos, a reordered queue and a late tab restore. Verify the selected entry and time, one restored queue, no autoplay and no replay of earlier adds. Keep browser restart separate from [restoring missing controls](12-restore-controls.md).

## Answer

After 2.0, restore the last watched YouTube queue once when the browser reopens. Keep the original order, select the same occurrence of the current video and return to the saved position. Leave it paused until the user presses **Play**. Keep focus where the browser put it.

The [queue evidence](20-youtube-queue-evidence.md) shows why a tab address alone cannot restore a queue. The [queue reader](../../../src/page/parsers/www-queue.ts#L30-L49) distinguishes repeated entries, but the [player](../../../src/page/read-parsers.ts#L191-L214) reports time by video. Neither proves that a browser can rebuild the queue paused. Require that proof for each supported browser and player.

### Permission and privacy

Update the [consent disclosure](../../rebuild/spec/04-features-accounts-data.md#15-the-consent-gate) and privacy policy before shipping. Require current consent, YouTube access and a separate opt-in on this browser. Explain the saved data, automatic opening of a background tab, seven-day lifetime and deletion controls. Clearing browser history may leave extension storage intact. Request no history access.

- Ask separately before saving signed-out activity. Warn about shared computers. A signed-out save belongs only to the same signed-out browser profile and container.
- Keep each signed-in save with its verified YouTube account, profile and container. On a switch, stop work and hide mismatched saves until the original context is verified. Never transfer them or extend their expiry. If identity is unknown, wait.
- Never save or restore in private windows. Never sync the opt-ins or viewing activity, export the saves or include them in diagnostics. The only exception to the [container storage rule](../../rebuild/spec/04-features-accounts-data.md#27-private-windows-and-containers) is a minimal local container reference for restoration. Disclose it, delete it with the save and refuse restoration if the original container cannot be verified.

### What to save

Keep one current copy per unfinished YouTube queue the user watched or edited after opting in. Include paused and manually assembled queues. Ignore untouched tabs, standalone videos, playlists, mixes and YouTube Music. Use the same [queue distinction](21-playing-queue.md#choose-the-destination) as **Add to playing queue**.

| Keep locally | Purpose |
|---|---|
| Ordered video IDs, including repeats | Rebuild every occurrence. Keep the current video separately if it plays outside the list. |
| Current occurrence in that order, or the outside-list marker, and playback time | Return to the right copy after a reorder. For a queue never played, record that there is no playback position yet. |
| A local queue reference, verified owner or signed-out scope and any required container reference | Keep independent queues apart, even when their videos match. |
| Last actual viewing, last user edit, save time and whether the copy is complete and current | Choose the last watched queue, enforce expiry and warn about missing changes. |

Store no titles, page addresses, raw player data or past commands. Capture order, current entry and time together. Reject a mixed reading if the player changes during capture. Use live entry IDs only within their own queue. After rebuilding, match by order and occurrence because IDs can change or recur.

Save changes on pause, completed seek, queue edit and entry change. Capture the latest position on exit when possible. During normal playback, checkpoint often enough to lose at most 15 seconds of playback if the final write is missed. Use the exact last position when available. Keep this separate from [Auto-add's watched stretches](../../rebuild/spec/04-features-accounts-data.md#46-watch-progress).

Use playback events and combine overlapping saves. Write only changed state. Keep idle tabs quiet. Measure the extra writes and wakes, including hidden playback, and record the follow-up feature's limits in the [running-cost budget](../../rebuild/spec/07-quality.md#768-running-cost). Keep the [event-driven rules](../../../docs/adr/0012-automatic-work-is-event-driven-scoped-and-paced.md) against polling, browser-wide tab listeners and waking discarded tabs.

Replace a complete save only with another verified complete save. If YouTube hides part of the list, a row is unreadable or a write fails, preserve the last good copy. Warn that changes are missing. Ask before using a known stale copy. If none exists, explain why the queue cannot be restored.

### Restore once

1. Start on [browser startup](../../../src/background/boot.ts#L60-L65). A worker wake, extension update, unlock or repair of missing controls cannot start another restore. After a crash or forced shutdown, use the same safety checks and warn that the latest changes may be missing.
2. Select the most recently watched unfinished queue by actual playback. An edit, a focused tab or a paused restore cannot promote another queue. Offer other eligible saves in the popup. If the last watched queue is hidden, needs a choice or cannot be identified uniquely, never substitute another. A queue assembled without viewing is available for manual recovery only.
3. Give native tab restoration the first opportunity. Reuse a verified matching tab. Wait for a possible match that is loading or unloaded without waking it. Keep the save available in the popup. A shared video ID or an old tab ID alone cannot establish a match. If uncertain, wait or ask. Never start a step that might play media without an explicit **Play**.
4. Once a matching tab is safely ruled out, open at most one background tab in the original context. If no YouTube tab can verify the account, start with a neutral YouTube page there. Verify the account or signed-out state before sending any saved video IDs. Reuse that tab for the queue.
5. Coordinate native tab arrivals, popup requests and interrupted attempts against the same saved copy. Recheck permissions, identity, the saved revision and live state before each change. Reuse an already restored queue. Never build a second copy in a late tab, repeat a batch after a lost reply or overwrite a newer queue. If the user starts a video or edits the queue, stop and offer the save separately without interrupting playback.
6. Verify the complete order, current occurrence, position and paused state before reporting success. Keep one continuing save even if the browser closes again before **Play**. Restoration itself must never trigger [Gather, Auto-add or replay of earlier actions](12-restore-controls.md#no-side-effects).

### When automatic restoration stops

| Situation | What the user can do |
|---|---|
| Playback might start during setup or seeking | Keep the save and explain the limitation. Offer manual recovery. Require an explicit **Play** before any step that could start playback. Starting muted or pausing afterward fails the automatic check. |
| A video is confirmed unavailable | Keep the original save. Offer retry or ask before skipping unavailable entries. Preserve the remaining order and require a replacement choice if the current video is missing. Leave the result paused. |
| The saved position is unreachable, including a moved live replay window | Keep the save. Offer retry or let the user choose a reachable position or another entry. Never silently jump to the live edge. |
| The recovered queue is partial or its identity is unclear | Explain what could not be verified. Preserve the complete save and check the existing result before trying again. |

### When to forget

- Expire each save seven days after the last actual viewing or user edit, whichever came later. A restart, retry or restore never renews it. Reject expired saves before use and remove them at the next opportunity.
- Forget a confirmed finished or cleared queue and a confirmed individual tab close while the browser stays open. Do not infer completion from one video ending or a missing panel. If closing the tab and quitting the browser are indistinguishable, keep the save for manual recovery only.
- **Forget** deletes one save. If the queue is still open, suppress saving for that queue until the user explicitly opts back in. Playback, seeking and edits cannot recreate it. New queues remain eligible.
- Turning off restoration, withdrawing consent or removing an account setup immediately cancels affected work and deletes its saves. Turning off signed-out saving does the same for signed-out queues. [Clear all data](../../rebuild/spec/04-features-accounts-data.md#48-clear-all-data) removes every save and opt-in. Prevent pending writes and late replies from bringing deleted data back. Leave YouTube's own queues and playlists alone.

### Acceptance cases

Run in Firefox and Chromium with disposable profiles. Verify the result in the player and queue, including the absence of playback before **Play**.

1. Play the second A in A, B, A at 30 seconds. Reorder it, save, quit and reopen. Check that the selected occurrence moved with the reorder. Repeat with the current video outside the list, a paused seek and a crash between checkpoints. Verify the exact saved position and the 15-second loss limit during normal playback.
2. Test an immediate, late, unloaded and missing native tab. Interrupt restoration after tab creation and during queue creation. Repeat the startup signal and open the popup concurrently. Verify one restored queue, no focus change, no extra entries and no replayed writes. Repeat a restart before **Play**.
3. Watch one queue, edit another and leave a third untouched. Verify the automatic choice and popup options. Start newer playback or change the destination mid-restore. Check that it survives. Repeat with an incomplete long queue, a failed save, an unavailable current video, an unreachable live position and a player that autoplays.
4. Test consent off and on, signed-out opt-in, account and container changes, private windows, expiry, an ambiguous close and a confirmed close. Finish, clear or forget a queue while saves are pending. Verify deletion and no recreation. Check withdrawal and **Clear all data** across restarts, including sync enabled.
