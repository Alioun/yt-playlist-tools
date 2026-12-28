# Installed acceptance check

This check installs the built extension in Chromium and Firefox and plays through the acceptance cases of six tickets. All pages, accounts and playlists are synthetic. Every address outside the fixture is refused.

| Ticket | Site | Cases |
|---|---|---|
| [03 Music recognition](../../../.scratch/feature-health/issues/03-music-recognition.md) | YouTube Music | `episode-cases.mjs` |
| [04 Feature status](../../../.scratch/feature-health/issues/04-feature-status.md) and [05 Recovery](../../../.scratch/feature-health/issues/05-recovery.md) | both | `status-cases.mjs` |
| [08 Music controls](../../../.scratch/feature-health/issues/08-music-controls.md) | YouTube Music | `music-cases.mjs` |
| [09 Gather tabs](../../../.scratch/feature-health/issues/09-gather-tabs.md) | YouTube | `gather-cases.mjs` |
| [18 Picker recovery](../../../.scratch/feature-health/issues/18-picker-recovery.md) | both | `picker-cases.mjs` |

```sh
remote-job -- bash -ec '
  bunx --no-install playwright install --with-deps --no-shell chromium firefox
  bun run build
  bun run build:firefox
  node tools/fixtures/installed-acceptance/check-browser.mjs chromium
  node tools/fixtures/installed-acceptance/check-browser.mjs firefox
'
```

One browser takes over an hour for all cases, so a run usually names some of them. The second argument is the start of a case name, and the third is a build folder:

```sh
node tools/fixtures/installed-acceptance/check-browser.mjs firefox "09-3"
node tools/fixtures/installed-acceptance/check-browser.mjs chromium "08-5 Play next key" /path/to/other/.output
```

A case name starts with its ticket and the number of the acceptance case, so `09-3` is the third case of the Gather ticket. Case 05-1 has no name of its own, because `04-1` and `04-2` prove it on the way. The numbers of ticket 18 leave out its cases Pin then pick, Pin only and Checked row, which [`installed-diagnostics`](../installed-diagnostics/) covers. Each case gets a new browser profile and takes 10 to 90 seconds. Four cases can run side by side on a quiet machine with 4 cores. The check prints `PASS` or `FAIL` for each case and exits with a nonzero status on any failure. It runs on builds with either version of the consent text.

On a busy machine, set `PATIENCE=2` or `PATIENCE=3`. It multiplies the time the check waits for a text or a state. The time limits of the extension stay the same, so a very busy machine can still fail a case.

## What runs

- The five files in the table above hold the cases. `music-page.mjs` and `www-page.mjs` hold what a user does and sees on each site.
- `bench.mjs` opens windows, tabs, Settings and the real toolbar popup, and reads what a user sees there.
- `server.mjs` plays YouTube. It records every playlist write, queue command and temporary list, and a case can make it refuse, fail or lose an answer. `web.mjs` puts it behind the real addresses.
- `bench.fault()` makes the extension's own background miss a request, lose or hold an answer, refuse a stale request or fail to write settings. It needs a small script that loads before the built background. `check-browser.mjs` adds that script only to cases with "settings" in their name.
- `check-browser.mjs` lets the extension into private windows only in cases with "private" in their name.
- `music.js`, `www.js` and `notices.js` extend the pages in [`installed-recovery`](../installed-recovery/).
- The install and popup code is shared with [`installed-diagnostics`](../installed-diagnostics/).

## What a pass covers

Each case checks the buttons, picker, notices, badge, popup and Settings text it is about. It also checks the exact playlist writes and queue commands and which tabs are open. A case that must write nothing checks that the server got no write. Private windows run in both browsers.

## What this leaves open

- Real YouTube pages, accounts and answers can differ from the synthetic ones.
- The check grants YouTube Music access in the manifest, because a headless browser can't accept the permission prompt.
- The automatic gathering cases use the number of video tabs in a window. The trigger for tabs opened in the background stays untested, because Playwright reports every Chromium page as visible.
- The background faults imitate a lost message or a full disk. The way a real browser fails can differ.
- Two playlist reads that cross within one tab can't happen on the page, because it sends them one at a time. In `05-6`, YouTube Music asks two YouTube tabs, and their answers arrive in the wrong order.
- A `KNOWN GAP` line names something a ticket requires and Perchling can't do yet, with the ticket that will add it. The case still passes. Once Perchling meets the requirement, the case fails until someone removes the marker. Today this covers the queue actions in `04-5`, which should work without a known account ([ticket 27](../../../.scratch/feature-health/issues/27-queue-without-account.md)).
- A `NOTE` line means Perchling missed the start of a video tab on a slow machine and the case loaded that tab again.
