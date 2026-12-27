# Do the request paths work in a signed-in browser?

Type: task
Status: open
Labels: wayfinder:task
Part of: [Rebuild (2.0)](../map.md)
Blocked by: 01, 21

## Question

Several facts the access decision ([ticket 10](10-youtube-access.md)) depends on can only be checked in a real, signed-in Chrome and Firefox ([ticket 02](02-request-context.md), section 8 of its doc). The agent builds a throwaway probe extension; the user loads it in their own browsers and runs it, following a checklist. Check:
- **Headers:** which request headers each sending place produces.
- **Own client:** can YouTube's own client machinery (`resolveCommand` and its network layer) send every request [ticket 01](01-youtube-requests.md) lists, reads included, so no extension code builds an auth header?
- **Cookies only:** does a same-origin `youtubei/v1` request carrying cookies but no `Authorization` header succeed? Is the session hash checked against `X-Origin` or `Origin`?
- **SAPISID:** can it be read from `document.cookie` while signed in?
- **Hidden frame:** does a hidden youtube.com frame (`/embed/<id>` or `/robots.txt`) load in a Chrome offscreen document and the Firefox event page? Do content scripts run in it, are the signed-in cookies and `ytcfg` there, and does a playlist edit succeed?
- **YouTube Music:** the same answers on music.youtube.com, for [ticket 21](21-youtube-music-internals.md)'s commands.
- **Prompt text:** the exact Firefox prompt text for the final permission set.

Record what was run and the results.

Also: run `docs/research/youtube-music/live-check.js` (branch `research/youtube-music`) signed in, in Chrome, Firefox and the installed YouTube Music app windows.

Also from [ticket 01](01-youtube-requests.md):
- which response shape `get_add_to_playlist` returns;
- whether `resolveCommand` hands back the response when given callbacks;
- whether the `yt-service-request` route reads data without opening YouTube's UI;
- whether a request with cookies but no auth hash counts as signed out;
- what a duplicate add does;
- whether `DATASYNC_ID` survives sign-out;
- how `#shorts-player` behaves.

## Probe

Branch `task/live-checks`, folder [`probes/live-checks/`](https://github.com/Alioun/yt-playlist-tools/tree/task/live-checks/probes/live-checks); the full steps are in its `CHECKLIST.md`. Each report entry is labelled with its check ID from tickets 07, 08, 10 (L1–L9, M1–M5, P1–P2), 11, 12, 26, 28 and 29. The hidden-frame spike was left out, since ticket 10 made it optional. Reports never contain cookie values, auth hashes or the `DATASYNC_ID` value.

1. Load `probes/live-checks` unpacked in Chrome (`chrome://extensions`, Developer mode), and as a temporary add-on in Firefox (`about:debugging`, pick `manifest.json`).
2. On a signed-in youtube.com tab and a music.youtube.com tab, tick **Allow write checks** in the red panel and press **Run probe**. Then do the by-hand extras from the checklist.
3. Press **Copy report** in each browser and paste the JSON back.

### Signed-out validation (2026-10-19)

These ran in headless Chrome for Testing 155 against live YouTube, signed out: 103 entries, no page errors, and redaction verified.

- **`resolveCommand` has moved.** No element on youtube.com has `resolveCommand` any more, and `ytd-app.handleCommandWithCommandHandler` passes no `commandController`. 1.5.0's queue bridge looks for `element.resolveCommand`, so it **likely does nothing on today's YouTube**. The global resolver can be found by shape at `default_kevlar_base.<key>.instance.resolveCommand` (the key was `O5`, which is minified and changes), and it does call `onSuccess` with the response.
- **Ticket 29 confirmed, signed out:**
  - the 1.5.0 queue command shows YouTube's "Added to Queue" for later adds;
  - removal with `params: "IAE%3D"` is quiet, and `onSuccess` gets `STATUS_SUCCEEDED`;
  - removal without params shows "Removed from Queue";
  - the quiet add returns a `setVideoId` with no toast;
  - an immediate quiet Undo got HTTP 200.
- **YouTube Music, signed out:**
  - the menu-item route works on a detached element;
  - the cast state is readable at `state.castStatus`;
  - `get_queue` returned 200 of a 500-song radio;
  - the store-only `MOVE_ITEM` comparison was inconclusive, because there's no server queue copy when signed out.
- **The auth hash** matches yt-dlp's three-part construction, and every signed-out request reads as signed out.
- **The made-for-kids flag:** `PLAYBACK_MODE_PAUSED_ONLY` on a made-for-kids test video, `ALLOW` on an ordinary one.

**Status:** waiting for the user's signed-in reports from Chrome and Firefox.

Also from [ticket 17](17-modules.md): half of P2 is answered from browser source. Both browsers clear script registrations on every update, and the start-up reconcile restores them. The probe becomes 2.0's `src/livecheck/`, and YouTube's resolver-by-shape lives in the live adapter's `command()`.

Also from [ticket 19](19-upgrade-and-rollout.md): P1 should confirm the expected prompt strings, including Chrome's music.youtube.com prompt. These results also decide the cookie line in the consent text and privacy policy, and Chrome's "Authentication information" disclosure.

Also from [ticket 27](27-youtube-music-controls.md), signed in:
- the Wiz like bar, and our Save next to it;
- whether the like repaints after our like;
- a YouTube Music toast that has an action, to compare colours;
- the album header at stacked widths;
- the installed app window.

About 1 in 4 fresh signed-out profiles got the Wiz miniplayer; forcing the flag alone gives a Wiz bar with no like.

**P1 settled from sources (2026-10-19):** Firefox's prompt strings come from Firefox's own string files and code, plus Mozilla's KB ([R83](../spec/resolutions.md#after-the-spec-firefox-prompts-and-data-collection-r83)). Chrome's come from Chromium's source (chapter 08 §5). During the live check, P1 only glances at the real dialogs.

## Settled by the user (2026-10-20)

Two checks grow with the user's decisions ([R84–R99](../spec/resolutions.md#the-users-decisions-of-2026-10-20-r84r99); spec 06 §6.2.15):
- **M3** also covers Save to library: its signed-in shape, and whether YouTube Music shows its own toast for it (R85).
- **M4** also checks that a key from any tab, set in the browser, reaches the background while the installed YouTube Music app's window has focus (R88).

## Added by ticket 31 (2026-10-20)

Gather tabs ([ticket 31](31-gathertube.md); [R136](../spec/resolutions.md#gathertube-r120r139); spec 06 §6.2.15) adds seven checks. G1 to G5 run signed in, on the scratch playlist; G6 and G7 are browser behaviour and need no account.
- **G1:** `edit_playlist` with 2, 50 and 200 `ACTION_ADD_VIDEO` actions in one request: accepted? Order kept? A `setVideoId` for each video?
- **G2:** the same request with one video already in the playlist: does youtube.com reject the whole request, skip that video, or add a copy?
- **G3:** YouTube's queue built with one `addToPlaylistCommand` carrying every ID, signed in, from a freshly opened watch tab: does it take 100 and 200 in order, and what's the most it takes?
- **G4:** `watch_videos` signed in: still the first 50 only, and nothing written to the account?
- **G5:** one `edit_playlist` with several `ACTION_REMOVE_VIDEO` actions by `setVideoId`: are exactly those entries removed?
- **G6:** in Chrome and Firefox, how each kind of tab reports itself to page code (`document.visibilityState` at `document_start`, the navigation type) and in `tabs.query` (`lastAccessed`): a middle-clicked video, "Open all in tabs", a tab restored at browser start (Chrome's "Continue where you left off", Firefox's "Open previous windows and tabs", with and without loading them on demand), a reopened closed tab, and a hidden tab reloaded. Also: does `lastAccessed` survive a browser restart?
- **G7:** reopening closed tabs for Undo: Firefox's `tabs.create({ discarded: true, title })` keeps them unloaded at their old place; what Chrome does with 20 tabs created in the background.

## What PR #89 changed while M2 waits (2026-11-18)

M2 hasn't run. PR #89 changed what 2.0 does in the meantime:
- The YouTube Music picker shows check marks. The YouTube Music specimen PR #89 parses (`addToPlaylistRenderer` with `playlistAddToOptionRenderer` rows) carries no selection state. So each check comes from a youtube.com tab on the same account, in a window of the same kind ([R202](../spec/resolutions.md#youtube-music-check-marks-2026-11-22-r202)).
- M2 still decides whether YouTube Music's own `get_add_to_playlist` answer carries membership (`containsSelectedVideos`). If it does, the checks no longer need a youtube.com tab. The parser already reads that state on YouTube Music when it's there.

## What PR #89 found about L2 and the signed request (2026-11-18)

PR #89's commits record these two YouTube changes. They aren't ticket 25 runs, so L2 stayed open until the signed-in run below.
- YouTube's service request no longer answered `account/account_menu` or `browse` (`64b90b2`). The account label, both playlist reads and create now send the signed request first, and keep the service request as the fallback ([ARC-ACC-11](../spec/06-architecture.md#622-routes)).
- YouTube no longer set `ytcfg` `VISITOR_DATA`, so the signed request never went out (`5f97000`). `X-Goog-Visitor-Id` now falls back to `INNERTUBE_CONTEXT.client.visitorData` ([06 §6.2.4](../spec/06-architecture.md#624-auth-signing-and-the-cookie-rule)).

## Signed-in run (2026-12-27)

The live-check page ran signed in for the first time, in Chrome for Testing 159 on the 2.0 candidate `1b0a752da`. YouTube passed 21 of 42 checks and YouTube Music 17 of 22. Probes in the same profile then found each cause. The product was wrong in these places, and the fixes are on `release/2.0`:

- **L2 failed.** No page answers `yt-service-request` any more, so the route is gone ([ARC-ACC-11](../spec/06-architecture.md#622-routes)).
- **L1 passed.** The resolver hands `playlistEditEndpoint` answers back and shows nothing, with one exception. YouTube shows its own error toast when an edit names a deleted playlist, on either route.
- **L6:** `ACTION_REMOVE_VIDEO` needs a `setVideoId`. Removing by video takes `ACTION_REMOVE_VIDEO_BY_VIDEO_ID`.
- **G5 passed.** Several removals in one request work, and the answer lists no results.
- **A deleted playlist** answers HTTP 404 with an error and no `status`. An add of a video that doesn't exist answers a success with no results.
- **Watch later** has an empty byline, which made the ownership read fail.
- **The miniplayer** no longer opens through the logo. The `i` key opens it, and the player's place in the page says that it's open.
- **M3:** likes and Save to library stick, and YouTube Music shows its own toast for both. Ours is gone ([YM-LIKE-7](../spec/03-youtube-music.md#11-like)).
- **M3, shapes:** a song saves through a feedback token and an album or playlist through a like of its playlist. A drawn item keeps its old data after either, so items now read their state from the app's store.
- **M5:** the cast state is an object, not a boolean. A real cast session is still unchecked.
- **`navigate`** worked but reported a failure, because YouTube Music writes into the endpoint it gets.
- **An account without playlists** gets a message where YouTube Music's list would be.
- **The hidden watch page** keeps the queue it last showed in its panel, while the playlist manager holds the live one. Undo and Play next read the old copy and failed on other pages ([ARC-ACC-35](../spec/06-architecture.md#6284-youtubes-queue-quiet-add-confirmation-and-undo)).

- **The hidden watch page** keeps the queue it last showed in its panel, while the playlist manager holds the live one. Undo and Play next read the old copy and failed on other pages ([ARC-ACC-35](../spec/06-architecture.md#6284-youtubes-queue-quiet-add-confirmation-and-undo)).

YouTube accepted a made-for-kids video into a playlist. Auto-add still skips those videos ([YT-AA-12](../spec/02-youtube.md)).

YouTube shows its own "Added to Queue" when several videos join a queue that already exists. The add itself works. The same doesn't happen for a new queue.

With the fixes, `8e4685050` passed all 33 YouTube and all 22 YouTube Music checks, in Chrome for Testing 159 and in Firefox 162, and each run cleaned up after itself. This isn't the release record, which needs the final candidate.
