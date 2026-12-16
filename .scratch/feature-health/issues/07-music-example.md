# Reproduce a failure on a supported Music item

Type: task
Status: resolved
Labels: wayfinder:task
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 01

## Question

Can the agent reproduce a rejected Music item whose native menu offers a command for one identifiable target?

Start with the [existing Music examples](01-music-evidence.md). If a live example is needed, record only the kind of page, the trigger, and the kind of item. A header can fail on navigation alone. Check hover, focus, and shortcut targeting separately. Leave the queue and playlists unchanged.

Reduce the example locally to the fields needed for a replay. Replace titles and identifiers, preserve matching and conflicting values, and omit URLs, account data, and tokens. Pair the failing example with one that must still fail because its target is ambiguous.

Record which command YouTube Music offers and where the reader fails. If the failure remains unreproducible, leave this ticket open. The shared status decisions remain independent.

## Answer

Perchling rejects a podcast episode even when **Play next** and **Add to queue** both target the episode. The [Music action rules](../../rebuild/spec/03-youtube-music.md#3-which-items-get-which-action) cover episodes whose native menu offers the action.

On 2026-12-16, signed-out YouTube Music returned a search row and a page header for the same episode. The row's declared video, both play buttons and both menus agreed on one video ID. Each menu offered `queueAddEndpoint` with the positions `INSERT_AFTER_CURRENT_VIDEO` and `INSERT_AT_END`. In each command, `queueTarget.videoId` and the `onEmptyQueue` watch command named the same video.

The [offline replay](../research/episode-replay.ts) preserves those relationships with replacement titles and IDs. Every retained field matched the two responses in memory after substitution. Run the replay from the repository root with `bun --no-env-file .scratch/feature-health/research/episode-replay.ts`. It checks the current failures, two conflicting targets and two working examples without running any menu command.

### Where the reader stops

| Example | Result |
|---|---|
| Episode search row | The [row reader](../../../src/page/read-parsers.ts#L337-L346) chooses the title's browse link before the play button. The [classifier](../../../src/page/read-parsers.ts#L307-L330) has no entry for `MUSIC_PAGE_TYPE_NON_MUSIC_AUDIO_TRACK_PAGE`. Removing only the title link lets the reader find `MUSIC_VIDEO_TYPE_PODCAST_EPISODE` and both commands. |
| Episode page header | The [header reader](../../../src/page/read-parsers.ts#L353-L378) requires a playlist ID. Both commands carry a video ID. The header has no navigation endpoint of its own, so classification fails. The existing album header still passes. |
| Conflicting examples | In one synthetic row the declared video differs from the play button. In one synthetic header the two commands target different videos. Both must stay rejected. |

### What triggers the read

Separate tests of the [controls](../../../src/site/features/music-actions/feature.ts#L247-L271) and [shortcut targeting](../../../src/site/core/items-music.ts#L357-L376) used the [local Music fixture](../../../tools/fixtures/items-music/harness.ts). It simulated the page elements, links and a different song playing.

- Navigation alone triggered the header read. Hover and keyboard focus caused no extra header read.
- With a matching watch link, hovering the row and focusing it each triggered a failed read. The Play next shortcut failed on both the row and the header after either trigger.
- With only the episode's `MPED` browse link, [link recognition](../../../src/site/core/items-music.ts#L90-L162) stopped before the item read. The shortcut reported an unrecognised item. Neither shortcut path fell back to the playing song.

Both episode reads returned `unavailable` and emitted `unrecognised` for `itemInfo` on `page-read.item-info`. The [reported build](https://github.com/Alioun/yt-playlist-tools/actions/runs/49409207331) used the same reader. The Firefox report included `rendererContext`. Neither [redacted outline](../../../src/page/read-gateway.ts#L87-L104) of the full episode data contained that field. The original item remains unidentified.

[Which Music items should Perchling recognise or skip?](03-music-recognition.md) can now consider the episode row and header separately. The [status decision](04-feature-status.md) applies to both regardless of which controls they get.
