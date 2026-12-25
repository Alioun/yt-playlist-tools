# Chrome Web Store dashboard answers

Use these answers in the Chrome Web Store Developer Dashboard. The patch release check compares this file with the previous release.

When data handling changes, update these answers, the [privacy policy](../site/privacy/index.html) and the consent version in the same minor release.

## Single purpose

> Perchling helps people organize videos and songs on YouTube and YouTube Music. They can save, queue or like items with a button or shortcut, save videos after watching a chosen percentage or gather open videos into a list, queue or playlist.

## Permission justifications

`storage`

> Stores settings, account labels, playlist choices and caches, shortcuts, channel filters and watch progress in the browser. Watch progress expires 30 days after the last playback. Session storage keeps recent saves and information needed to undo a gather. Optional Chrome Sync copies settings and account setups across browsers.

`scripting`

> Registers scripts for enabled features and loads them into open YouTube tabs. The popup and Settings use scripts to check the current tab and read account and playlist data on demand.

`https://www.youtube.com/*`

> Perchling reads the current video and playback progress for Auto-add. It listens for configured shortcuts, displays the selected buttons and sends playlist requests through the user's YouTube tab. Gather tabs reads YouTube tab addresses and titles in a window to collect videos manually or automatically. Perchling closes tabs only when the user chooses that option.

`https://music.youtube.com/*` (optional)

> Requested only when the user switches on a YouTube Music feature, extends their playlist shortcuts to YouTube Music, or switches on keys from any tab. It adds the quick-action buttons and keys to YouTube Music, catches the shortcut keys there, and runs YouTube Music's own queue, save and like actions in that tab.

`contextMenus` (optional)

> Requested only when the user switches on Save from the browser's menu. It adds a Save to ▸ entry to the browser's right-click menu on YouTube video links and watch pages, and is given back when the user switches that off.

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
| Web history | Yes | Which videos were watched, kept as watch progress for up to 30 days, and the YouTube videos open in a window, read during manual or automatic gathering |
| User activity | Yes | Playback progress, the shortcut keys pressed, and clicks on the extension's controls |
| Website content | Yes | Playlist names and thumbnails, and video and channel titles |

<!-- PROVISIONAL: untick Authentication information only if the signed-in route checks confirm no shipped route reads the session cookie. -->

Confirm all three certifications before checking them. Perchling does not sell user data, use it for unrelated purposes or use it for credit or lending decisions.

## Privacy policy URL

https://alioun.github.io/yt-playlist-tools/privacy/

## Test instructions

> Sign in to YouTube with a test account that has a channel and a playlist. Keep that tab open. On Perchling's first-run page, select Auto-add and Playlist shortcuts. Continue, review the disclosure and agree. Choose a playlist. In Settings under YouTube, set Auto-add's default percentage to 0%. Play a video outside that playlist and check the result in the popup. Try the Watch later shortcut shown in Settings on a different video. In Settings under YouTube Music, enable Quick actions and grant site access. Try Play next on a song.

## Distribution

Use the intended item in the verified publisher account. Create it only if it does not exist. Select all regions and **Public** visibility. Choose manual publication after approval and verify the hold before requesting review. Keep `PUBLISH_CWS=false` during launch and Firefox patches.

Wait for approval of the matching Chrome package and [seven stable days](../.scratch/feature-health/issues/16-launch-checks.md#seven-stable-days) after the verified public Firefox update. If Firefox needs a fix, cancel the older Chrome review or staged publication. Submit the matching higher version on the same item and restart the count after the public Firefox replacement passes verification.

Repeat the [publication checks](../.scratch/feature-health/issues/16-launch-checks.md#before-chrome-publication) before publishing manually. Verify the live item ID, version, fresh install and links before advertising Chrome.
