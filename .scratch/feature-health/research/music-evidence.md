# Which Music items can trigger this signal?

**All four item families can trigger it.** The [report](../map.md#what-the-report-establishes) identifies a failed item read. It leaves the page, renderer, rejected field and intended action unknown. Keep the current acceptance rules until a failing example identifies the target and its native action.

## What the report tells us

The [Music reader](../../../src/page/live-reads/music.ts#L15-L24) reads the closest renderer's `data` and checks its automix ancestry separately. The [gateway](../../../src/page/gateway/music.ts#L25-L35) passes the data to `parseItem` without the element's tag. The [signal](../../../src/page/read-gateway.ts#L87-L131) distinguishes absent data (`missing`), exceptions (`threw`) and present data the parser rejects (`unrecognised`). The report [omits the watch ID](../../../src/background/compose/diagnostics.ts#L67-L87), but the title rules out the reader's boolean-only automix context. The gateway always reports `pageType: "other"`.

[Header scans](../../../src/site/features/music-actions/feature.ts#L247-L266) can run [after navigation](../../../src/site/features/music-actions/feature.ts#L328-L351) without a click. Hover, focus and [queue lookups for the playing song](../../../src/site/kit/music/quick.ts#L172-L191) also request item details. Both [Quick actions and Quick-action shortcuts](../../../src/shared/features/registry.ts#L146-L171) require this read. [Check now](../../../src/background/compose/diagnostics.ts#L8-L19) skips it.

## Reproducible cases

At `c4305454f`, I set each renderer's `data` to a [synthetic specimen](../../../src/page/gateway.specimens.ts#L55-L125) and ran `itemInfo` on a child button through the [local page setup](../../../src/page/live-reads.bun-test.ts#L22-L41). Each rejection returned `unavailable` and emitted `unrecognised` on `read.target.data` for `page-read.item-info`.

| Renderer | Accepted control | Change that triggers rejection |
|---|---|---|
| [List row](../../../src/page/read-parsers.ts#L333-L346) | `rawListRow()` works with the title run or the play overlay. Removing both queue commands leaves the library action. | Change only `playlistItemData.videoId` to a different valid ID. Adding a top-level title alone also bypasses column extraction. |
| [Two-row card](../../../tools/fixtures/items-music/specimens.ts#L48-L73) | An album or artist browse card parses even without menu commands. | Remove the album's `browseId`, or change the artist's page type to [`MUSIC_PAGE_TYPE_USER_CHANNEL`](https://github.com/Alioun/yt-playlist-tools/blob/c6e9c202fde964f3d20e6fa06c468133a828422c/docs/research/youtube-music.md#L302). The [classifier](../../../src/page/read-parsers.ts#L307-L330) has no mapping for that type. |
| [Queue item](../../../src/shared/contracts/media.ts#L117-L141) | `rawQueueItem().playlistPanelVideoRenderer` with `selected: true` parses. | Delete `navigationEndpoint.watchEndpoint.index`. Selection or a Remove command requires that ID. |
| [Album or playlist header](../../../src/page/read-parsers.ts#L349-L367) | `rawPageHeader()` needs just one valid queue command in its sole menu. Either position works. | Remove both commands, duplicate the menu, give one command another playlist ID, or use an [invalid insert position](../../../src/shared/contracts/endpoints.ts#L31-L41). |

The [signed-out prototype](../../rebuild/issues/27-youtube-music-controls.md#L218-L229) confirmed actions on all four families. One separate lead concerns [wrapped queue rows](https://github.com/Alioun/yt-playlist-tools/blob/e5ec1fc657ea5ea98fcbad0bf1975e9983fdc472/docs/research/queue-reorder.md#L62-L78). With `w = { primaryRenderer: rawQueueItem() }`, [`parseQueue([{ playlistPanelVideoWrapperRenderer: w }])`](../../../src/page/read-parsers.ts#L223-L231) reads ID 7. As element data, `w` fails `itemInfo`. Neither this wrapper nor the standard list row has the reported top-level title.

## What would justify a change

The [outline](../../../src/shared/contracts/shape-outline.ts#L78-L134) merges unknown keys and array entries, drops values and cuts nested objects. I added `auxiliary.rendererContext.commandContext.onTap.innertubeCommand` with a synthetic watch endpoint to each header. The valid header and the cases with missing commands, conflicting IDs or an invalid position produced **identical outlines**. All contained the [three reported clues](../issues/01-music-evidence.md). The original specimen lacks that path. [Music's parser](../../../src/page/read-parsers.ts#L370-L430) never uses it to select an action.

Keep one [redacted local example](../../../docs/adr/0005-breakage-caught-on-device-fixed-by-releases.md) with the renderer tag, trigger, minimal failing `data` and expected native menu command. Replace titles and IDs with placeholders that preserve type, relevant prefixes, equality and conflicts. Keep queue index, selection and automix context where relevant. Omit URLs, tokens and account data.

A reader bug needs a failing replay that ties [the native command](../../rebuild/spec/03-youtube-music.md#3-which-items-get-which-action) to one stable target. Pair it with a conflicting example that must still fail. A readable item can lack the [requested action](../../../src/site/core/items-music.ts#L177-L187). [Ambiguous links](../../../src/site/core/items-music.ts#L140-L162) can stop a shortcut before the read. Neither case nor a [failed item read](../../../src/site/core/items-music.bun-test.ts#L289-L306) may redirect it to the playing song.
