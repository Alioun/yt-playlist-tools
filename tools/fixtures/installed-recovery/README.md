# Check control recovery in installed builds

Run this command at the repository root with Node 24 and Bun on the build host.

```sh
timeout -k 10 540 remote-job -- bash -ec '
  bunx --no-install playwright install --with-deps --no-shell chromium firefox
  bun run build
  bun run build:firefox
  node tools/fixtures/installed-recovery/check-browser.mjs
'
```

The check exits with a nonzero status on failure. Keep the output with the commit that produced the builds, including partial observations and missed deadlines. Each run prints the browser and extension versions.

## Read the timings

The page records `startMs` on its own clock once it can run scripts, the tab is visible and the site's controls have layout. This includes pages where Perchling never answers. On a return, the fixture starts a new measurement when the tab becomes visible or just before the simulated return if it stayed visible. Popup repair starts just before the request to open the popup.

Both inputs share that start. The page reports elapsed milliseconds for each step.

- `readyMs` records the first frame the fixture observes an enabled, visible button or a live Alt+P binding. The fixture checks both before the first click. Button layout alone cannot prove a working click handler.
- `inputMs` records the browser's click or Alt+P event. The shortcut follows dismissal of the first picker.
- `playlistMs` records the first frame with the visible playlist row after that input. Both rows must appear within 5,000 ms of the same start. The runner never subtracts the first interaction or resets the deadline after a late response.

Subtract `inputMs` from `playlistMs` to see how long the response took, including the Save to menu on YouTube. The page also reports handshake times since the start in `helloMs` and cumulative counts for the document. In the lost reply case, `earlyKeyMs` must fall between the two replies. The runner rounds times up for display and checks the original values.

## What runs

The runner installs copies of both builds in disposable profiles. Chromium loads an unpacked extension. Firefox uses WebDriver BiDi for a temporary install. To configure Firefox, the runner replaces the copy's onboarding page with a script that sends the same consent request used in Chromium. Profiles that need Music access move its declared optional origin to required permissions.

The recovery profiles add a separate observer to the copied manifest on permitted sites. It reads the extension's confirmed settings and checks the live shortcut registration in the isolated world without sending a command or waking the background. The runner leaves the built scripts unchanged.

Playwright serves local pages at the two site origins and blocks other page requests. The pages supply synthetic account, player and playlist data. The local service doubles count playlist edits. The runner checks the video and playlist on the one simulated add after recovery. No browser profile or signed-in account is needed.

## What a pass covers

- Click the watch button and its Save to menu item on YouTube, or the player bar button on Music. Then press Alt+P. Each action must open one picker for the playing item.
- Switch tabs ten times and replace the controls. The runner sends a focus event on return because headless Chromium can keep both tabs visible. The extension must send no recovery hello or feature load request.
- Drop one page handshake reply. Check the combined two-second timeout and one-second delay. Ignore an early key press and require both inputs to show the playlist within five seconds of site readiness. Drop two replies and check for a third attempt before a new focus event.
- Remove feature files from both sites' registrations while retaining the page, core and kit. Require one feature load request per site and working controls in the same document.
- Check disabled controls and missing Music access. After an account switch, the page guard must reject the first membership check or a pending YouTube playlist refresh before any service request. The loading picker must close and a second shortcut must do nothing.
- In Chromium, stop the extension worker and verify its next instance handles fresh input. Remove both registrations for one site, reload with no handshake, open the popup and verify the registrations and controls return.

## Update with both sites open

Build both browsers as above, then run the check with `--update`.

```sh
node tools/fixtures/installed-recovery/check-browser.mjs --update
```

The runner opens a YouTube and a YouTube Music page with the button, the picker key and a Shift+S shortcut turned on. It then installs a later build over the first one. Chromium reloads the unpacked extension from changed files. Firefox gets a second temporary install.

Both open pages must keep their document and pass the button and key checks again. Shift+S must save once and show one message. New pages on both sites must pass the same checks. In Chromium, the runner also compares the saved consent. There, a video that was half watched and closed before the update must need only the other half for auto-add. The runner cannot read Firefox's extension storage, so there the working controls stand in for it. The [Firefox upgrade rehearsal](../firefox-upgrade/README.md#update-with-youtube-tabs-open) reads the record itself and checks the progress.

A store update replaces the package through the browser's updater. This check starts the new version the way a developer reload does.

## What this leaves open

This measures forced failures in headless browsers. Native Windows lock and sleep cycles, private windows, revocation during pending work, stalled background settings, stale handlers and Firefox popup and background restarts still need separate checks. The player double detects playback calls. It does not play media.
