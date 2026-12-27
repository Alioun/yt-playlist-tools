# Installed acceptance check

This check installs the built extension in Chromium and Firefox and plays through two sets of acceptance cases. The first is [Music controls](../../../.scratch/feature-health/issues/08-music-controls.md) on YouTube Music. The second is [Gather tabs](../../../.scratch/feature-health/issues/09-gather-tabs.md) on YouTube. All pages, accounts and playlists are synthetic. Every address outside the fixture is refused.

```sh
remote-job -- bash -ec '
  bunx --no-install playwright install --with-deps --no-shell chromium firefox
  bun run build
  bun run build:firefox
  node tools/fixtures/installed-acceptance/check-browser.mjs chromium
  node tools/fixtures/installed-acceptance/check-browser.mjs firefox
'
```

One browser takes about 20 minutes for all cases, so a run usually names some of them. The second argument is the start of a case name, and the third is a build folder:

```sh
node tools/fixtures/installed-acceptance/check-browser.mjs firefox "09-3"
node tools/fixtures/installed-acceptance/check-browser.mjs chromium "08-5 Play next key" /path/to/other/.output
```

A case name starts with its ticket and the number of the acceptance case, so `09-3` is the third case of the Gather ticket. Each case gets a new browser profile and takes 10 to 90 seconds. Four cases can run side by side on a quiet machine with 4 cores. The check prints `PASS` or `FAIL` for each case and exits with a nonzero status on any failure. It runs on builds with either version of the consent text.

## What runs

- `music-cases.mjs` and `gather-cases.mjs` hold the cases.
- `bench.mjs` opens windows, tabs, Settings and the real toolbar popup, and reads what a user sees there.
- `server.mjs` plays YouTube. It records every playlist write, queue command and temporary list, and a case can make it refuse, fail or lose an answer. `web.mjs` puts it behind the real addresses.
- `music.js`, `www.js` and `notices.js` extend the pages in [`installed-recovery`](../installed-recovery/).
- The install and popup code is shared with [`installed-diagnostics`](../installed-diagnostics/).

## What a pass covers

Each case checks the buttons, picker, notices, badge, popup and Settings text it is about. It also checks the exact playlist writes and queue commands and which tabs are open. A case that must write nothing checks that the server got no write. Private windows run in both browsers.

## What this leaves open

- Real YouTube pages, accounts and answers can differ from the synthetic ones.
- The check grants YouTube Music access in the manifest, because a headless browser can't accept the permission prompt.
- The automatic gathering cases use the number of video tabs in a window. The trigger for tabs opened in the background stays untested, because Playwright reports every Chromium page as visible.
- A `NOTE` line means Perchling missed the start of a video tab on a slow machine and the case loaded that tab again.
