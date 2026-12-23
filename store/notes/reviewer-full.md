<!-- scripts/amo-metadata.ts strips comments and leaves the four test account fields for the private reviewer step. -->
What this is
This update follows version 2.0 of Perchling for YouTube™ on the existing youtube-playlist-tools listing. It keeps the same add-on ID. Version 1.x used the YouTube Data API with credentials supplied by each user. Version 2.0 removes those credentials and uses the user's signed-in YouTube tab. It has no identity permission or developer server.

How it works
- After agreement, scripting.registerContentScripts registers the enabled features for each site. A MAIN world script talks to YouTube's page code. The isolated world runs the site core, the UI kit if needed and the enabled features.
- scripting.executeScript loads code in open tabs, including the playlist picker and page jobs on demand. The popup and Settings can request account and playlist data even when no persistent feature runs on that site. The popup checks whether the active tab responds and can offer Retry or Reload.
- The package contains all scripts. There are no static content scripts, web-accessible resources or remote code.
- Keys from any tab declares three commands. The user assigns keys in Firefox's shortcut settings.
- Add to playing queue checks open YouTube tabs across windows for the current video, queue order, player state and matching account or signed-out session. It keeps private and regular windows separate and stays in the same Firefox container. For the optional menu on other sites, it reads the selected direct YouTube link, ignores tracking parameters and sends only the video ID to YouTube. It never follows redirects or injects into the surrounding site. The popup asks which account or session to use if several qualify. It keeps the result for that tab in memory for up to a minute.
- Gather tabs finds the YouTube videos in a window with tabs.query({ windowId, url }). Host access allows this without the tabs permission. It opens a watch_videos list, builds a queue in a new tab or adds the videos to a playlist. It closes source tabs only if requested. Automatic gathering is optional.

Requests to YouTube
- On www.youtube.com, playlist edits try YouTube's command resolver, its service handler and then a signed request. Listing playlists, checking membership and creating playlists start with a signed request. Channel lookups use unsigned requests for public data.
- Signed requests go to /youtubei/v1/ on the same origin. The page reads YouTube's session cookie to sign them. Perchling never stores or logs the cookie. There is no cookies permission or Origin rewriting.
<!-- PROVISIONAL: reconcile signed routes and cookie disclosure with the signed-in route table before submission. -->
- On music.youtube.com, the extension uses YouTube Music's own network, menu, queue and navigation handlers. For podcast episodes, it checks that the queue action targets the episode.
- Request paths include playlist/get_add_to_playlist, browse, browse/edit_playlist, playlist/create, account/account_menu, navigation/resolve_url, next, reel/reel_item_watch and music/get_queue. YouTube's own commands handle the queue, likes and library changes.
<!-- PROVISIONAL: confirm the endpoint list against the signed-in route table. -->

Permissions
- storage holds settings, account setups, playlist caches, watch progress and optional local queue saves. Perchling requests no history permission.
- scripting registers scripts and runs code in open tabs.
- https://www.youtube.com/* is the only site requested at install.
- https://music.youtube.com/* is optional. Perchling requests it for YouTube Music features, playlist shortcuts on Music and Keys from any tab.
- The Firefox build declares contextMenus at install. Save to ▸ and Add to playing queue each have their own opt-in.
- notifications is optional. Only link actions can show a generic result or a prompt to open Perchling. Notifications omit titles, links and account details. Without permission, and always in private windows, Perchling uses the toolbar badge.

Data handling
Consent version 2 pauses features until new and existing users click Agree. Reviewing the updated notice preserves existing feature choices. Link actions, notifications and queue saving each require a separate choice. YouTube actions use the account in the tab. Browser sync is off by default. Perchling sends no analytics or diagnostic reports. Open Diagnostics in Settings to see the local report. Report a problem shows the proposed fields first. Opening the issue form sends those fields to GitHub. Submitting the issue makes them public.

Saved queues
Queue saving requires YouTube access and a separate opt-in on this browser. Perchling saves video IDs in order, the current entry and playback time. It records references to the queue, account and container, when the user watched or edited the queue, when Perchling saved it and whether the copy is complete and current. It checks for a matching paused queue after restart. Saves stay in the original profile, container and account. Signed-out saves need another opt-in and are visible to anyone signed out in that profile and container. Saves and both choices never sync. Exports and diagnostics omit saves.
Saves expire seven days after the last viewing or edit. Forget in the popup deletes one. Disabling signed-out saving or removing an account setup deletes the affected saves. Disabling saving, withdrawing consent or clearing extension data deletes all saves. Clearing browser history may leave them intact.

Private windows
Perchling keeps no private browsing history, account cache or watch progress. It keeps private queue actions in memory and never saves or restores private queues.

Source
See SOURCE_CODE_REVIEW.md in the sources ZIP. Install with npx --yes bun@1.4.5 install --frozen-lockfile and build with npm run build:firefox on Node 24.

Test account
- {email} / {password}, with the backup codes {code1} and {code2} for Google's sign-in check.

Try it on a fresh install
1. Sign in to youtube.com with the test account. Leave that tab open.
2. On the first-run page, select Auto-add, Playlist shortcuts and Queue button on thumbnails. Continue, review the disclosure and agree. Allow Music access if prompted.
3. Choose a test playlist for Auto-add. In Settings under YouTube, set the default percentage to 0%. Play a video outside that playlist and check the result in the popup.
4. On another video, use the Watch later shortcut shown in Settings. Use Undo in the save message.
5. Start a YouTube queue. In another window on the same account, hover a thumbnail and click Add to playing queue. Right-click the button for Add to queue in this tab.
6. In Settings under YouTube Music, turn on Quick actions and allow site access. On music.youtube.com, hover over a song and try Play next.
7. In Settings under Diagnostics, run Check now. Some checks need a specific item and run only during normal use.
8. In Settings under YouTube, enable the queue link menu. Right-click a direct YouTube video link on another site and choose Add to playing queue. Check the toolbar badge and popup. Enable notifications separately and repeat.
9. Turn on Save YouTube queues on this browser. Watch or edit a queue, then open Saved queues in the popup on that YouTube tab. Choose Forget and check that the copy disappears.
