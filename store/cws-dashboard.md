# Chrome Web Store dashboard answers

Use these answers in the Chrome Web Store Developer Dashboard. The patch release check compares this file with the previous release.

When data handling changes, update these answers, the [privacy policy](../site/privacy/index.html) and the consent version in the same minor release.

## Single purpose

> Perchling helps people organize videos and songs on YouTube and YouTube Music. They can save, queue or like items with a button or shortcut, save videos after watching a chosen percentage or gather open videos into a list, queue or playlist. Users can also queue a direct YouTube link from another site or keep a local copy of a queue.

## Permission justifications

`storage`

> Stores settings, account labels, playlist choices and caches, shortcuts, channel filters and watch progress in the browser. Watch progress expires 30 days after the last playback. Session storage keeps recent saves and information needed to undo a gather. Optional Chrome Sync copies settings and account setups across browsers. If the user turns on queue saving, Perchling stores ordered video IDs, the current entry and playback time locally. Each copy includes references to the queue, account and container, the last viewing, edit and save times and whether the copy is complete. Saves expire seven days after the last viewing or edit. Signed-out saving requires separate consent. Anyone signed out in the same profile and container can see those copies. Saves and both saving choices never sync. Exports and diagnostics omit saves. Perchling never saves or restores queues in private windows.

`scripting`

> Registers scripts for enabled features and loads them into open YouTube tabs. The popup and Settings use scripts to check the current tab and read account and playlist data on demand.

`https://www.youtube.com/*`

> Perchling reads the current video and playback progress for Auto-add. It listens for configured shortcuts, displays the selected buttons and sends playlist requests through the user's YouTube tab. Gather tabs reads YouTube tab addresses and titles in a window to collect videos manually or automatically. Perchling closes tabs only when the user chooses that option. Add to playing queue checks YouTube tabs across windows for the account or signed-out session, current video, queue order and player state. If the user enables local queue saving, Perchling checks for a matching paused queue after restart. It keeps accounts, private windows and containers separate.

`https://music.youtube.com/*` (optional)

> Requested only when the user switches on a YouTube Music feature, extends their playlist shortcuts to YouTube Music, or switches on keys from any tab. It adds the quick-action buttons and keys to YouTube Music, catches the shortcut keys there, and runs YouTube Music's own queue, save and like actions in that tab.

`contextMenus` (optional)

> Perchling requests this permission in Chrome for two independent menu options. Save to ▸ works on YouTube. Add to playing queue works on direct YouTube video links on other sites. Perchling extracts the video ID from the selected link and sends it to YouTube without reading the surrounding page or following redirects. Perchling releases the permission when both menu options are off.

`notifications` (optional)

> If the user opts in, Perchling shows a generic result or a prompt to open the popup after a link action. Notifications contain no video, link or account details. Private windows and browsers without notification permission use the toolbar badge.

## Remote code

Choose "No, I am not using remote code." Everything ships in the package. The extension sends YouTube's own requests and hands YouTube's command objects back to YouTube's page code. It never downloads code to run.

## Data usage

Check these categories against the candidate and the published policy.

| Category | Tick | Because |
|---|---|---|
| Personally identifiable information | Yes | The browser stores account identifiers, display names, handles and picture links. Optional sync includes them |
| Health information | No | Not handled |
| Financial and payment information | No | Not handled |
| Authentication information | Yes | The page reads YouTube's sign-in cookie to sign requests |
| Personal communications | No | Not handled |
| Location | No | Not handled |
| Web history | Yes | Watch progress for up to 30 days, videos in tabs gathered manually or automatically, selected YouTube links and optional local queue saves for seven days after the last viewing or edit |
| User activity | Yes | Playback progress, queue edits and their times, shortcut keys and clicks on extension controls |
| Website content | Yes | Playlist names and thumbnails, video and channel titles, and ordered queue entries |

<!-- PROVISIONAL: untick Authentication information only if the signed-in route checks confirm no shipped route reads the session cookie. -->

Confirm all three certifications before checking them. Perchling does not sell user data, use it for unrelated purposes or use it for credit or lending decisions.

## Privacy policy URL

https://alioun.github.io/yt-playlist-tools/privacy/

## Test instructions

> Sign in to YouTube with a test account that has a channel and a playlist. Keep that tab open. On Perchling's first-run page, select Auto-add, Playlist shortcuts and Queue button on thumbnails. Continue, review the disclosure and agree. Choose a playlist. In Settings under YouTube, set Auto-add's default percentage to 0%. Play a video outside that playlist and check the result in the popup. Try the Watch later shortcut shown in Settings on a different video. In Settings under YouTube Music, enable Quick actions and grant site access. Try Play next on a song. Start a YouTube queue and click the Perchling thumbnail button in another window on the same account. Enable link actions, notifications and local queue saving separately in Settings under YouTube.

## Distribution

Use the intended item in the verified publisher account. Create it only if it does not exist. Select all regions and **Public** visibility. Choose manual publication after approval and verify the hold before requesting review. Keep `PUBLISH_CWS=false` during launch and Firefox patches.

Wait for approval of the matching Chrome package and [seven stable days](../.scratch/feature-health/issues/16-launch-checks.md#seven-stable-days) after the verified public Firefox update. If Firefox needs a fix, cancel the older Chrome review or staged publication. Submit the matching higher version on the same item and restart the count after the public Firefox replacement passes verification.

Repeat the [publication checks](../.scratch/feature-health/issues/16-launch-checks.md#before-chrome-publication) before publishing manually. Verify the live item ID, version, fresh install and links before advertising Chrome.
