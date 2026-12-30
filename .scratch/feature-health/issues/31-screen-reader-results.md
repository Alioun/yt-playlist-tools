# Make every result audible in a screen reader

Type: task
Status: ready-for-agent
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

Found by the [screen-reader pass](../../rebuild/spec/05-ui.md#511-accessibility-as-decided) before 2.0.0. The fixes wait until after that release, because each control that the pass operated could still be reached, understood and used.

## The pass for 2.0.0

NVDA 2026.3.2 read and operated the popup and settings on Windows Server 2025, in Chromium 159 and Firefox 162. The packages were the ones built from the release candidate `ba7cde4f7`, with made-up account data and no connection to YouTube.

- **Read in full:** the popup, all eight settings sections and the first-run page. NVDA gives every control a name, a role and its state. Tab leaves each page at the end.
- **Operated in the toolbar popup:** switches, Pause, Gather without an open video, an auto-add playlist, adding and removing a shortcut, Recent adds, and opening and closing the consent dialog on a new install.
- **Operated in settings:** switches, the percentage field, the button position, key recording with a conflict, adding and removing a shortcut with Undo, choosing the quick-save playlist, copying and opening a problem report, settings sync, withdrawing consent, clearing data and removing an account.
- **Operated with simulated answers:** the popup's site tabs and video details, sliders, the appearance choice, Gather's options, the playlist chooser of a shortcut, the empty form for a new playlist, and the picker behind **Save to…** with a failed save. The picker ran on the popup page in a tab.
- **Read but not operated:** the channel filter.
- **Never appeared:** a created playlist, a successful save, the confirmations for the channel filter and for importing settings, and the result of **Check now**.
- **Not covered:** VoiceOver and other screen readers.

The runs of 2026-12-30:

| Run | Script | What it did |
| --- | --- | --- |
| [52735223976](https://github.com/Alioun/yt-playlist-tools/actions/runs/52735223976) | [`69220121d`](https://github.com/Alioun/yt-playlist-tools/tree/69220121d6585ff0ce5ee52ccfab2de3f47593a9/tools/fixtures/screen-reader) | Reading every page, with simulated answers in Chromium |
| [52736737114](https://github.com/Alioun/yt-playlist-tools/actions/runs/52736737114) | [`52fb3948d`](https://github.com/Alioun/yt-playlist-tools/tree/52fb3948dce8f7bd3bf4614be985ae18fa56864a/tools/fixtures/screen-reader) | Operating controls with simulated answers |
| [52737964063](https://github.com/Alioun/yt-playlist-tools/actions/runs/52737964063) | [`1c8be04ef`](https://github.com/Alioun/yt-playlist-tools/tree/1c8be04eff6415f0b9f51a9c76eb50c2b31c000b/tools/fixtures/screen-reader) | Operating controls against the real background, and the picker with simulated answers |
| [52739105518](https://github.com/Alioun/yt-playlist-tools/actions/runs/52739105518) | [`0867e9dbb`](https://github.com/Alioun/yt-playlist-tools/tree/0867e9dbbf18e8ef4fe1cdabd33394a4e82951ce/tools/fixtures/screen-reader) | The toolbar popup, also on a new install |

In the second and third runs, some groups stopped because the script couldn't find a control or open the popup. The later runs repeated the parts that the record above needs.

SHA-256 of the packages:

- Chrome: `d8caf587001cfd31824f1d4bfc0fc4980906a5fd4ea5f624f73c29d158cc5172`
- Firefox: `19a621a2418e54bbec13f9b21efdd933355842b845a75b47319eedb61027f6b5`

## What is wrong

1. **Some results appear without being read.** This happened in both browsers with "Shortcut removed" and its Undo, "No YouTube videos are open in this window.", "Couldn't pause or resume auto-add. Try again." and "Withdrawn. Every feature has stopped in this browser." Adding a shortcut and clearing a key also say nothing. **Copy** says "Copied." only in Firefox's settings, and **Copy diagnostics report** never does.
2. **A confirmation opens silently.** This affects **Withdraw and pause everything**, **Clear all data…** and **Remove** for an account. The next Tab reads the whole question. Escape doesn't close it.
3. **The focus is lost while something saves.** After a person ticks an auto-add playlist, turns on settings sync, records or clears a key, removes a shortcut or answers a confirmation, no control has the focus. The next Tab usually continues from the same place. After removing an account it can jump to the top of the page or into the browser's toolbar. NVDA often leaves out the new state too.
4. **Two dialogs leave out their explanation.** The consent dialog reads only its title, so the person has to move through it to hear what they agree to. The dialog for a key that is already in use reads its title and first button, and leaves out which action uses the key.
5. **The "saved data" notice repeats.** Without a YouTube tab, NVDA reads the notice again each time its age changes, about once a minute.
6. **Some buttons don't say what they act on.** Every row has the same **Remove this shortcut** and **Name of this shortcut**, and each account has the same **Remove**.
7. **Symbols are read by their character names.** The arrows and dots in the first-run texts become "filled right-pointing small triangle" and "vertical ellipsis". NVDA also reads each feature's description there twice.
8. **In Firefox's toolbar popup, Escape in a dialog closes the whole popup.** In Chromium it closes the dialog and returns to the button that opened it. Firefox also stops Tab on the scrolling area and reads all of it.

## Where to start

- The silent messages in point 1 have two causes. The four quoted sentences are in an element with `role="status"` that is added together with its text. Keep an empty status element on the page and change its text, as Check now in `src/ui/settings/sections/Diagnostics.svelte` does. The other actions have no status element at all: both copy buttons only change ordinary text, and adding a shortcut or clearing a key shows no message.
- Connect each explanation in point 4 to its dialog with `aria-describedby`. The key dialog is in `src/ui/keys/KeyRecorder.svelte`.
- The lost focus comes from controls that are disabled while they save, or removed. Keep a busy control focusable with `aria-disabled`, and move the focus to the next sensible control after a removal.
- Find out first whether an extension can keep Firefox from closing the popup on Escape. If it can't, record that and leave it.

The script that drives NVDA is on the branch [`ci/screen-reader`](https://github.com/Alioun/yt-playlist-tools/tree/ci/screen-reader), in `tools/fixtures/screen-reader`. A push to that branch runs it on GitHub's Windows machines. Keep the branch until this ticket is done.

## Done when

- NVDA reads each result in point 1, each question in point 2 and each explanation in point 4 without another key press, in both browsers.
- After each action in point 3, a control has the focus.
- Points 5 to 7 are fixed, and point 8 is fixed or recorded as a limit of Firefox.
- Everything listed above under "Never appeared" passes the same check.
