# Which Music items should Perchling recognise or skip?

Type: grilling
Status: resolved
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 07

## Question

For each [reproducible Music example](07-music-example.md), what evidence identifies the intended item and the actions YouTube Music actually offers?

Decide when to offer buttons, when to skip a target, and how to explain a failed shortcut. Cover missing menu commands and conflicting identities. A shortcut must never act on another song. A parser change needs a failing example and a nearby example that must still be rejected.

If the evidence cannot establish a supported item, record the remaining gap and keep the current acceptance rules. The shared status work can continue.

## Answer

Offer **Play next** and **Add to queue** independently on the [reproduced podcast episode row and header](07-music-example.md). Each enabled action needs its own native command for the same episode. The original Firefox item remains unidentified. Keep the existing rules for other item types and actions.

### Identify one episode

Use the play button's `MUSIC_VIDEO_TYPE_PODCAST_EPISODE` and video ID to identify the episode. On a search row, the title can open the episode page while the play button plays it. On a header, the play button and menu can identify the episode without a playlist ID.

Accept an episode page link as the only visible link when the ID after the `MPED` prefix matches the play button's video ID. Check the row's declared video and any watch link when present. A title, link prefix or menu label alone cannot identify the target.

Check all queue commands on the item, including what each would play [with an empty queue](../../../src/page/gateway/music-queue.ts#L202-L224). If any of these IDs disagree, skip the entire item. This includes a conflict in an incomplete command or in an action the user disabled. Never choose between conflicting targets.

### Offer only verified actions

Match the [native menu commands](../../rebuild/spec/03-youtube-music.md#3-which-items-get-which-action) by insert position. `INSERT_AFTER_CURRENT_VIDEO` offers Play next. `INSERT_AT_END` offers Add to queue. Verify the destination for each command. Never build one command from the other.

| What the menu offers | Controls and diagnostics |
|---|---|
| One verified command and no other queue command | Offer only that action. |
| An incomplete command with no conflicting ID | Hide that action and record its failure locally. Keep any other verified action. |
| A readable menu with neither queue command on an identified episode | Hide both. Record **every occurrence** locally, including repeat observations of the same item. The menu read succeeded. |
| An unreadable menu, uncertain identity or conflicting targets | Skip the item and record the local failure. |

Use the same checks for buttons and shortcuts. Show row controls on hover or keyboard focus. Check headers on navigation without waiting for either. On a click or key press, verify the current item and command again. If the item changed, stop. A failed attempt on an item must never act on the playing song.

For an unknown, conflicting or changed target, ask the user to point at the item again. For a known item with a missing or incomplete command, name the action that is unavailable on that item. Explain every failed press. Passive checks stay quiet. Keep [diagnostics on the device](../../../docs/adr/0005-breakage-caught-on-device-fixed-by-releases.md) and follow the [item failure rules](04-feature-status.md) even when a diagnostic repeats.

### Acceptance cases

- Start with the [offline replay](../research/episode-replay.ts). The matching row and header should offer both queue actions. Keep the row without a title link and the album header working. Both conflicting examples must still fail.
- With a different song playing, test hover, keyboard focus and the shortcut after each with only a matching episode link. Repeat with a mismatched link and with a target that changes during the read. No failed attempt may change playback or the queue.
- On the working row without a title link, change only one command's `queueTarget.videoId`. Repeat with only its `onEmptyQueue.watchEndpoint.videoId` changed. The [current reader](../../../src/page/read-parsers.ts#L370-L392) accepts both variants. Require rejection in each case, even if the other command matches.
- Omit each command in turn. In separate tests, give each command an invalid insert position without changing its target. Verify the remaining button and shortcut, the failed shortcut's explanation and the diagnostic for the damaged command.
- Read the same menu without queue commands twice. Count two local observations, show no feature warning and keep the next readable item usable.
