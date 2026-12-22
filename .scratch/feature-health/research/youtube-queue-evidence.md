# What Perchling can verify about a playing YouTube queue

Answers [ticket 20](../issues/20-youtube-queue-evidence.md) for [YouTube queues after 2.0](../map.md#youtube-queues-after-20). Base `6a88f7a3d`. Paths are relative to this file.

**Labels.** **Tested** means an offline test in this repository covers it, run on 2026-12-22. **Recorded** means a committed live log shows it. **Read** means a statement from code or documentation that nothing executes. **Untested** means no evidence exists.

## Answer

- Perchling has no YouTube equivalent of Music's Playing now. Every queue job runs in a tab that its caller already picked: the clicked card's tab, the tab under the browser menu, or the tab that Gather opened. Nothing finds "the tab whose queue is playing" across tabs.
- In the tab, Perchling reads YouTube's queue as a `TLPQ…` list. That covers its order, each entry's `setVideoId`, duplicates and the playing entry. It confirms an addition only by that entry's identity. These reads are tested offline against synthetic data.
- Playback position is read from the player and keyed by video ID only. Nothing ties it to a queue entry, and no code seeks, pauses or saves a queue.
- YouTube's queue does not survive a reload, and a `TLPQ` link opens no list (recorded, Chrome 155, signed out). Restoration therefore means building a new queue with new `setVideoId`s. "The same occurrence" has to be stored as a position in the saved order, never as a `setVideoId`.
- On any website, both browsers give the clicked link's URL through `linkUrl` without reading the page. Today the menu only shows on youtube.com, and it saves to playlists, not to the queue.

## 1. Which tab, which queue, which entry

| Claim | Status | Evidence |
|---|---|---|
| A queue job runs in one tab named by its caller. The thumbnail button uses its own tab. Gather uses the tab it created. | Tested | [`gather.ts:307-343`](../../../src/background/gather/gather.ts), [`queue-button.gateway.bun-test.ts`](../../../src/site/features/queue-button/queue-button.gateway.bun-test.ts) |
| Keys from any tab use this tab order: the focused window's active tab, then audible tabs, then the most recently used, in the same window kind and with discarded tabs skipped. Only the Watch later key and the Music keys use it, and no queue job does. | Tested | [`any-tab.ts:42-47`](../../../src/background/compose/any-tab.ts), [`any-tab.bun-test.ts:23`](../../../src/background/compose/any-tab.bun-test.ts) |
| `audible` means "produced sound over the past couple of seconds". A paused queue, or one paused for the whole restore, is never audible. | Read | [Chrome `tabs.Tab`](https://developer.chrome.com/docs/extensions/reference/api/tabs#type-Tab) |
| The queue is the panel data whose `playlistId` starts with `TLPQ`. It is read from each `ytd-playlist-panel-renderer` and then from `yt-playlist-manager.getPlaylistData()`, which off the watch page is the only holder. | Tested on synthetic DOM | [`live-www-queue.ts:18-26`](../../../src/page/adapters/live-www-queue.ts), [`live-www-queue.bun-test.ts:12`](../../../src/page/adapters/live-www-queue.bun-test.ts) |
| The playing entry comes from the panel's `currentIndex`. When that index falls on YouTube's display row, which has an `indexText` and no `setVideoId`, the value is `null`, and absent when unknown. | Tested | [`www-queue.ts` parser:19-49](../../../src/page/parsers/www-queue.ts), [fixture test:83](../../../tools/fixtures/gateway-www-queue/gateway.bun-test.ts) |
| A `TLPQ` queue belongs to the browser session that created it. Another visitor session gets HTTP 403 when it edits the queue, so every edit has to run inside the user's own tab. | Recorded at the request level, signed out | [youtube-queue-undo research §1](https://github.com/Alioun/yt-playlist-tools/blob/7c6753aa015d047a904634d0c72c23014e43d02e/docs/research/youtube-queue-undo.md#1-what-the-queue-is) |

**Queue, playlist or single video.** The `TLPQ` prefix marks a queue, with title "Queue". `watch_videos` gives a `TLGG…` "Untitled List" with Loop and Shuffle. A saved playlist has neither prefix. A single video has no panel, and `getPlaylistData()` returns nothing. This is recorded in [`youtube-queue-and-watch-videos-log.txt`](../../../docs/research/gathertube/youtube-queue-and-watch-videos-log.txt) and coded in `parseQueuePanel` and `hasQueueList`. End cards use `ytd-playlist-panel-renderer[playlist-type='TLPQ']` ([queue-button README](../../../src/site/features/queue-button/README.md#end-screens)). When a playlist plays and the user adds a video, YouTube seeds a new queue from that playlist's panel (read: undo research §4, "When there's no Undo").

## 2. Order, duplicates and position

- **Order and duplicates (tested).** `contents` keeps panel order. One video may appear as several entries with distinct `setVideoId`s. A repeated `setVideoId` or an unreadable entry rejects the whole panel ([parser:30-49](../../../src/page/parsers/www-queue.ts)). See fixture tests "duplicate video IDs confirm only the distinct new entry" (line 113) and "queueAddList reports a truthful partial count and never counts pre-existing duplicates" (line 600).
- **Full order has three known gaps.**
  1. `contents` holds about 200 entries on each side of the playing one. With 250 entries and the playing one at index 0, entries 200 to 249 were missing (recorded, undo research §4 "Long queues"). [QM], one of the third-party queue extensions that research studied, reports 79 of 18,038 for a large list.
  2. The www parser skips `playlistPanelVideoWrapperRenderer` rows without a signal, because `panelEntry` returns `null` for them. The Music parser does unwrap them ([`read-parsers.ts:223-225`](../../../src/page/read-parsers.ts)). [UNS], another studied extension, unwraps them on www. If YouTube wraps a queue row, Perchling's saved order drops it, and a `currentIndex` that lands on the wrapped row reads as the display row. **Untested.**
  3. `setVideoId`s are unique only within one list. Two fresh queues got the same sequence (recorded, undo research §3).
- **Position (tested, separate from the queue).** The player read returns `pos`, `len`, `rate` and `playing` for the watch-page or miniplayer player, and rejects values that aren't finite ([`read-parsers.ts:192-213`](../../../src/page/read-parsers.ts), [`gateway.bun-test.ts:315`](../../../src/page/gateway.bun-test.ts)). The sample names a `videoId` and no entry. Mapping a position to a duplicate occurrence needs `currentIndex` read in the same turn. **Untested.**
- **No seek, pause or save.** A search for `seekTo`, `pauseVideo` and saved queue state in `src` finds nothing. Restore at a time is pure proposal. YouTube's documented way to start at a time is only the Share panel's "Start at" checkbox ([YouTube Help 57741](https://support.google.com/youtube/answer/57741)). No primary source documents a URL time parameter.

## 3. Confirming an addition to that tab

- The thumbnail button's `queueAdd` sends the quiet edit `browse/edit_playlist {ACTION_ADD_VIDEO, params: "IAE%3D"}` on the current `TLPQ` list ([`requests.ts:65-67`](../../../src/page/gateway/requests.ts)). Without a queue, it runs the card's own `addToPlaylistCommand`. It confirms when YouTube's answer names `setVideoId` and the same `videoId`, or when exactly one new `setVideoId` for that video appears in the same list within 5 s ([`www-queue.ts:293-352`](../../../src/page/gateway/www-queue.ts)). A replaced list never confirms. A lost answer reports `confirmed: false`, never success. Tested: fixture tests at lines 50-314 and 39 passing tests.
- An add with no card data, which is the case for a link from another site, goes to the open queue's list and is `unavailable` without one (tested, fixture line 267). Today, a link from another site therefore cannot start a queue.
- Two rapid presses run one at a time in the app-state lane (tested, line 122). A send repeated after `confirmed: false` can add the video twice. Only a fresh `setVideoId` tells the two adds apart (spec [YT-Q-07](../../rebuild/spec/02-youtube.md#L1185-L1196)).
- The signed-in behavior of the quiet route is unverified. YT-Q-05 is still PROVISIONAL ([spec:1179](../../rebuild/spec/02-youtube.md#L1179)).

## 4. Thumbnail button, Gather and the browser menu

| | Destination | Picks the tab by | Confirms by |
|---|---|---|---|
| [Thumbnail button](../../rebuild/spec/02-youtube.md#L1166-L1196) | The open queue in the clicked tab, or a new one | The click | Answer or panel `setVideoId` (tested) |
| Gather to queue | A **new** tab: the first video loads, then one `addToPlaylistCommand` adds the rest | Creates it | Every submitted occurrence in the panel (tested, fixture 569-600) |
| [Browser menu](../../rebuild/spec/02-youtube.md#L1397-L1405) | Playlists only: quick-save, Watch later, picker. No queue item | The tab under the menu | The add flow, not the queue |

Gather never targets an existing queue, and its queue tab plays the first video ([spec YT-GT-14](../../rebuild/spec/02-youtube.md#L1491-L1493)).

## 5. A YouTube link on an unrelated site

- **Perchling today (tested).** Menu items carry `documentUrlPatterns: ["https://www.youtube.com/*"]` ([`any-tab.ts:247-254`](../../../src/background/compose/any-tab.ts)), so they never show elsewhere. `videoOfUrl` accepts only `www.youtube.com` `/watch?v=` and `/shorts/` ([`any-tab.ts:49-59`](../../../src/background/compose/any-tab.ts), test line 36). It rejects `youtu.be`, `m.youtube.com`, `music.youtube.com`, `/embed/` and `/live/`.
- **What browsers provide (read).** Both browsers pass `linkUrl`, "if the element is a link, the URL it points to", and `pageUrl` ([Chrome `contextMenus`](https://developer.chrome.com/docs/extensions/reference/api/contextMenus#type-OnClickData), [MDN `OnClickData`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/menus/OnClickData)). Firefox adds `linkText`. Chrome's page lists no `linkText`. `targetUrlPatterns` filters on an anchor's `href` in both browsers, so the item can show only on YouTube links on any site, with no page read ([MDN `menus.create`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/menus/create)). Title and duration are not available without reading the page or YouTube.
- **Still unproven.** The click arrives in the unrelated site's tab, so a queue add needs a separate YouTube tab chosen by rules that don't exist yet. An unrelated-site link is a URL that Perchling cannot verify as matching the link's visible text. Redirect wrappers, such as a search engine's click-tracking `href`, hide the YouTube URL from `targetUrlPatterns`. **Untested.**

## 6. What survives a restart or native tab restoration

| Item | Survives? | Source |
|---|---|---|
| YouTube's `TLPQ` queue | No: reload gives no panel, and the link in a new tab gives no list | Recorded, [`youtube-queue-80-100-log.txt`](../../../docs/research/gathertube/youtube-queue-80-100-log.txt) lines 7-8 and 15-16, [`youtube-queue-and-watch-videos-log.txt`](../../../docs/research/gathertube/youtube-queue-and-watch-videos-log.txt) line 7 |
| Tab IDs | No: "unique within a browser session" | [Chrome `tabs`](https://developer.chrome.com/docs/extensions/reference/api/tabs#type-Tab) |
| `storage.session` | No: cleared "when the browser restarts" | [Chrome `storage`](https://developer.chrome.com/docs/extensions/reference/api/storage) |
| `storage.local` | Yes, until uninstall, and through history clearing | Same |
| Firefox `sessions.setTabValue` | Survives a tab close and restore. MDN doesn't say whether it survives a browser restart. It needs the `sessions` permission. Chrome has no such call, though the MDN compatibility table could not be read to confirm that | [MDN `sessions`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/sessions) |
| Restored tabs | They may come back discarded or unloaded, so no content script runs until the user activates them | `Tab.discarded` (Chrome `tabs`), [Gather research](../../../docs/research/gathertube.md) row E |
| Menu items | Firefox event pages keep them. Perchling rebuilds them in `reconcileMenu` anyway | MDN `menus.create` |

A browser restart is the only witness for `runtime.onStartup` ([`boot.ts`](../../../src/background/boot.ts)). Building a queue with `addToPlaylistCommand` and `openMiniplayer` starts playback in the miniplayer (read: undo research §4, and `queueList(…, false)` in [`requests.ts:78-95`](../../../src/page/gateway/requests.ts)). A paused restore needs a pause that no code has yet, and has to stop autoplay before it begins. youtube-queue-persist ([QP] in undo research §8) rebuilds the queue with one command and refuses to save a partial queue, which is prior art for the save side.

## 7. Missing evidence and safe checks

All checks below use a throwaway browser profile, signed out unless stated, and public test videos.

1. **Wrapped rows.** In Chrome and Firefox, dump `getPlaylistData().contents` key names for a 5-entry queue, and look for `playlistPanelVideoWrapperRenderer`. Add a synthetic specimen either way.
2. **Order beyond the window.** Build a 250-entry queue with the playing entry at index 0, then read `contents.length` and `currentIndex`. Repeat at index 240.
3. **Occurrence plus position.** Queue A, B, A. Play the second A to 30 s, then read `currentIndex`, the entry's `setVideoId` and `getCurrentTime()` in one turn.
4. **Cross-tab add.** Open two YouTube tabs with one queue each. Add through `queueAdd` without a target in the non-active tab, and check that `confirmed` names only that tab's list.
5. **Restart.** Save the queue order and position to `storage.local`. Quit and reopen with session restore. Record the restored tab's ID, `discarded` and `status`, and whether a Firefox `sessions.getTabValue` value survives.
6. **Paused rebuild.** Rebuild an N-entry queue with one `addToPlaylistCommand`. Measure whether playback starts before a pause can land, then whether seeking entry k to t s keeps it paused.
7. **Unrelated-site link.** In a test page with plain, `youtu.be`, `m.` and redirect-wrapped links, check which links match a `targetUrlPatterns` item and what `linkUrl` reports in each browser.
8. **Signed in.** Repeat checks 3 and 4 signed in, because YT-Q-05 is provisional.

## Tests run

- `cd tools/fixtures/gateway-www-queue && AGENT=0 bun test --timeout 15000 ./consumer.bun-test.ts ./gateway.bun-test.ts`: 39 pass, 0 fail.
- `AGENT=0 bun test --timeout 30000 ./src/page/adapters/live-www-queue.bun-test.ts ./src/site/features/queue-button/queue-button.gateway.bun-test.ts ./src/background/compose/any-tab.bun-test.ts`: 15 pass, 0 fail.
