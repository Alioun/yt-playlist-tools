<!-- scripts/amo-metadata.ts strips comments and leaves the four test account fields for the private reviewer step. -->
What this is
Perchling for YouTube™ is version 2.0 of YouTube Playlist Tools on the existing youtube-playlist-tools listing. It keeps the same add-on ID. Version 1.x used the YouTube Data API with credentials supplied by each user. Version 2.0 removes those credentials and uses the user's signed-in YouTube tab. It has no identity permission or developer server.

How it works
- After agreement, scripting.registerContentScripts registers the enabled features for each site. A MAIN world script talks to YouTube's page code. The isolated world runs the site core, the UI kit if needed and the enabled features.
- scripting.executeScript loads code in open tabs, including the playlist picker and page jobs on demand. The popup and Settings can request account and playlist data even when no persistent feature runs on that site. The popup checks whether the active tab responds and can offer Retry or Reload.
- The package contains all scripts. There are no static content scripts, web-accessible resources or remote code.
- Keys from any tab declares three commands. The user assigns keys in Firefox's shortcut settings.
- Gather tabs finds the YouTube videos in a window with tabs.query({ windowId, url }). Host access allows this without the tabs permission. It opens a watch_videos list, builds a queue in a new tab or adds the videos to a playlist. It closes source tabs only if requested. Automatic gathering is optional.

Requests to YouTube
- On www.youtube.com, playlist edits try YouTube's command resolver, its service handler and then a signed request. Listing playlists, checking membership and creating playlists start with a signed request. Channel lookups use unsigned requests for public data.
- Signed requests go to /youtubei/v1/ on the same origin. The page reads YouTube's session cookie to sign them. Perchling never stores or logs the cookie. There is no cookies permission or Origin rewriting.
<!-- PROVISIONAL: reconcile signed routes and cookie disclosure with the signed-in route table before submission. -->
- On music.youtube.com, the extension uses YouTube Music's own network, menu, queue and navigation handlers. For podcast episodes, it checks that the queue action targets the episode.
- Request paths include playlist/get_add_to_playlist, browse, browse/edit_playlist, playlist/create, account/account_menu, navigation/resolve_url, next, reel/reel_item_watch and music/get_queue. YouTube's own commands handle the queue, likes and library changes.
<!-- PROVISIONAL: confirm the endpoint list against the signed-in route table. -->

Permissions
- storage holds settings, account setups, playlist caches and watch progress.
- scripting registers scripts and runs code in open tabs.
- https://www.youtube.com/* is the only site requested at install.
- https://music.youtube.com/* is optional. Perchling requests it for YouTube Music features, playlist shortcuts on Music and Keys from any tab.
- Firefox requires contextMenus at install. The "Save to" submenu appears only when the user turns on "Save from the browser's menu".

Data handling
The first-run page explains data use and asks for agreement. YouTube actions use the account in the tab. Browser sync is off by default. Perchling sends no analytics or diagnostic reports. Open Diagnostics in Settings to see the local report. Report a problem shows the proposed fields first. Opening the issue form sends those fields to GitHub. Submitting the issue makes them public.

Private windows
Perchling keeps no private browsing history, account cache or watch progress.

Source
See SOURCE_CODE_REVIEW.md in the sources ZIP. Install with npx --yes bun@1.4.5 install --frozen-lockfile and build with npm run build:firefox on Node 24.

Test account
- {email} / {password}, with the backup codes {code1} and {code2} for Google's sign-in check.

Try it on a fresh install
1. Sign in to youtube.com with the test account. Leave that tab open.
2. On the first-run page, select Auto-add, Playlist shortcuts and Queue button on thumbnails. Continue, review the disclosure and agree. Allow Music access if prompted.
3. Choose a test playlist for Auto-add. In Settings under YouTube, set the default percentage to 0%. Play a video outside that playlist and check the result in the popup.
4. On another video, use the Watch later shortcut shown in Settings. Use Undo in the save message.
5. On the home page, hover over a thumbnail and click the queue button. Check the queue in that tab.
6. In Settings under YouTube Music, turn on Quick actions and allow site access. On music.youtube.com, hover over a song and try Play next.
7. In Settings under Diagnostics, run Check now. Some checks need a specific item and run only during normal use.
