# Feature status and recovery on YouTube and YouTube Music

Labels: wayfinder:map

## Destination

Plan how Perchling keeps controls available on both sites and restores them after Windows unlocks without restarting Firefox. Define the checks and name changes for Firefox 2.0 and Chrome. For a follow-up release, plan how users can add videos to a playing YouTube queue across tabs and windows and return to it after closing the browser.

## Notes

Work on shared status, Music item recognition, playlist choices and startup recovery can proceed independently. This map ends with decisions and test cases for implementation and publication.

- Review every feature on both sites. If Perchling cannot read one item, skip that item and keep the others usable. Record the failure and explain a failed click or key press.
- Keep **Check now** read-only. Distinguish an untested read from a successful one in Settings and the copied diagnostics report.
- Require a reproducible example before expanding the Music items Perchling accepts. An unreadable pointed-at item must never redirect an action to the playing song.
- Treat missing controls after unlock as a separate problem. Check whether Perchling ran in the tab, received current settings and attached its controls. Prove recovery on Firefox for Windows before launch.
- Follow the [glossary](../../GLOSSARY.md), [Music targeting rules](../rebuild/spec/03-youtube-music.md#5-the-playing-song-and-the-pointed-at-item), [feature status rules](../rebuild/spec/04-features-accounts-data.md#52-status), and [on-device diagnostics policy](../../docs/adr/0005-breakage-caught-on-device-fixed-by-releases.md). Use Wayfinder with `research` and pstack's `how` for evidence, and `grilling` for product decisions.

### Release direction

Rename the existing Firefox Add-ons listing to **Perchling for YouTube™** with 2.0. Move the repository to `Alioun/perchling` and the listing to a Perchling URL only if [old links and updates survive](issues/14-rename.md).

Publish Firefox 2.0.0 after verification, without a public beta. Test upgrades before publication. Publish Chrome after seven stable days on public Firefox and store approval. Follow the [direct release decision](../../docs/adr/0016-direct-firefox-release.md).

### YouTube queues after 2.0

Let the user add a video to the end of the playing queue from YouTube cards and watch pages, or through the browser menu on a YouTube link on another website. Keep the current video playing.

When the browser reopens, restore the queue automatically in its original order. Reuse the restored tab when possible. Return to the same entry and playback position, paused until the user presses Play. Neither feature blocks Firefox 2.0.

### What the reports establish

On Firefox 162 for Windows, [Perchling 1.5.0.277](https://github.com/Alioun/yt-playlist-tools/actions/runs/49409207331) recorded one `unrecognised` signal for `page-read.item-info`. Quick actions and Quick-action shortcuts both showed **Not working**. The account, cast state, and playing song checks passed.

Both features [require the same item read](../../src/shared/features/registry.ts). Perchling has [one route for that read](../../src/page/routes/music.ts). A rejected item can therefore [stop both features in that tab](../../src/background/monitor/derive.ts). [Check now](../../src/background/compose/diagnostics.ts) skips reads that need an item.

The user also reports intermittent missing controls, especially after locking and unlocking Windows. Refreshing the page leaves them missing. Quitting Firefox completely and reopening it restores them. The cause remains unknown.

In the Music playlist picker, one row reports a saved song and a rejected choice together. The screenshot shows Undo and Try again. Verify the song's playlist membership separately from the choice Perchling remembers for future saves.

The user reports that Perchling's buttons on a YouTube Music card trigger a prompt to leave the page. Dismissing the prompt lets the action work. YouTube Music's own Play button works without a prompt or reload.

## Decisions so far

- [Which Music items can trigger this signal?](issues/01-music-evidence.md) All four item families can trigger it. A valid header and three rejected variants produced the same redacted outline.
- [Where can one failure disable unrelated work?](issues/02-failure-scope.md) The Music controls, Queue button, and Card menu can stop before they try the next item. Gather can block a destination across tabs.
- [When should a failure change feature status?](issues/04-feature-status.md) Item failures alone never change status. A confirmed shared failure warrants **Not working** only when no enabled action works.
- [What proves a feature works again?](issues/05-recovery.md) One newer success in the affected tab clears only the matching failure. Recheck during normal use and never replay a past action.
- [Which skipped reads should Check now name?](issues/06-untested-reads.md) Count only attempted reads. Explain skipped routine reads and untested reads tied to current problems. Keep cleared signals in report history.
- [Reproduce a failure on a supported Music item](issues/07-music-example.md). Perchling rejects a podcast episode's row and header even when both queue commands match its play button. The original item remains unidentified.
- [Which Music items should Perchling recognise or skip?](issues/03-music-recognition.md) Offer each verified queue action on episode rows and headers. Skip the item if targets conflict. Log every readable episode menu that offers neither command.
- [Where can Perchling lose controls after Firefox wakes?](issues/10-startup-evidence.md) Missing registrations or stalled background startup can affect fresh tabs. Settings timeouts and detached controls also occurred in offline tests.
- [What must change before Perchling can publish under its new name?](issues/11-release-evidence.md) The release script skips a direct 2.0.0 launch. Both builds link to a missing privacy page. Signed development installs need upgrade tests.
- [Which Music controls count as available?](issues/08-music-controls.md) Count each enabled button and assigned key separately. Keep working uses and switch off the feature when the user removes its last control.
- [Why can Music report a saved song and a rejected playlist choice?](issues/17-picker-evidence.md) On both sites, pinning a playlist and then choosing the same row can show a rejection even though the item and the destination are both saved.
- [When should Gather share a failure across tabs?](issues/09-gather-tabs.md) Share repeated player failures within an account and privacy context. Check each new queue independently. Switch playlist tabs only before a write and keep uncertain sources open.
- [Why does a Music quick action prompt the user to leave the page?](issues/19-music-card-navigation.md) A simulated card handler requested navigation while the button queued the item once. The cause in Firefox remains unconfirmed.
- [How should Perchling restore missing controls without a browser restart?](issues/12-restore-controls.md) Repair confirmed gaps quietly on return or when the popup opens. Allow one delayed recheck before offering Retry. If only the tab stays silent after Retry, let the user choose whether to reload it.
- [What proves that controls recover on Firefox for Windows?](issues/13-windows-verification.md) Require 14 native Windows cycles per site in each browser plus forced failures. A single confirmed miss of the five-second deadline blocks Firefox publication, apart from the [accepted miss in 2.0.0](issues/13-windows-verification.md#accepted-miss-in-200).
- [How can the repository and Firefox listing move without breaking links?](issues/14-rename.md) Move GitHub before the final candidate only if old links and updates survive. Rename the listing with 2.0 and move its address after verifying the upgrade. Either address can stay put.
- [How should the first public release work without a beta?](issues/15-publication.md) Sign development builds under a separate ID. Hold GitHub downloads until Firefox updates work and Chrome publication until approval and seven stable days on the latest Firefox release.
- [What can Perchling verify about a playing YouTube queue?](issues/20-youtube-queue-evidence.md) Perchling can confirm an addition in a known tab. Finding the playing queue and restoring it paused at the same entry and time still need browser tests.
- [How should the picker recover when the song saves but the choice fails?](issues/18-picker-recovery.md) Show playlist membership separately from the next destination. Retry only the failed step and offer Undo only for a confirmed new entry.
- [What evidence clears each store for publication?](issues/16-launch-checks.md) Verify the public Firefox upgrade from 1.4.5 before counting seven stable days. Chrome also requires approval and fresh checks on the matching build.
- [How should a video reach the YouTube queue already playing?](issues/21-playing-queue.md) After 2.0, the Perchling button and optional link menu prefer the only playing queue. Ask when the target is unclear and start a queue only where playback can continue uninterrupted.
- [How should YouTube restore a queue when the browser reopens?](issues/22-restore-queue.md) After opt-in, restore only the last watched queue at the same entry and time, paused. Keep other unfinished queues available locally for seven days.
- [Should one-click Save go ahead when the playlist list can't be read?](issues/23-save-with-unreadable-list.md) Yes, once Perchling has checked the account. An account it can't check still stops the save.

## Not yet specified

## Out of scope

- Implementation, public renames and store submissions follow this planning work.
- Automatic uploads, raw page data in reports, and running actions to test them would violate the diagnostics policy.
