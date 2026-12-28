# Time the installed Chromium build

This check measures the built Chromium extension against the time and running-cost budgets in [the quality spec](../../../.scratch/rebuild/spec/07-quality.md#765-in-page-time). Run it at the repository root after a build:

```sh
bun run build
node tools/fixtures/installed-timing/check-browser.mjs
```

It exits with a nonzero status when a median is over its budget. `--soft` allows 1.5 times each budget, for machines other than the reference machine. `--consent=1` sets up the release branch, whose disclosure is still version 1.

The absolute limits are set for an idle Ryzen 5 5600X. Other running work lengthens every time here, so record how busy the machine was beside the figures. Counts don't depend on the machine.

## Parts

Name one or more parts to run only those. Each takes one to two minutes.

| Part | What it measures |
|---|---|
| `loads` | Main-thread time from injection until the page settles, less the same page without Perchling, at normal speed and at a quarter of it. Longest task. |
| `pickers` | Alt+P to a painted picker, for the first open and for a later one. |
| `use` | Heap, what 96 more cards add, one unmatched key, one pointer move over cards and one in-app navigation. |
| `running` | A minute idle and a minute of playback: calls into Perchling's code, its time, messages to the background and storage writes. |
| `pages` | The popup's and Settings' first frame with their switches, in a fresh profile and in later opens. |

## How it measures

Playwright serves the [recovery check's page](../installed-recovery/site.html) at both site origins and blocks every other request. Profiles are disposable, and no account is needed.

The heap figure is the whole page's JavaScript heap after a forced collection, less the same page without an extension. It includes about 250 KB that Chromium spends on any extension's script world.

The page's video lasts ten minutes, so a minute of playback crosses 10 % of it, as in an ordinary video. `use` and `running` read the main thread's processor time from a browser trace. Each outermost call into the extension's files counts, whatever started it. The trace hides Perchling's `timeupdate` and `yt-navigate-finish` listeners inside the event the page fires. The page has no listener of its own for those events, so each counts whole, less what the browser needs to dispatch an event nobody hears.

Every load in `loads` has to show that its features work, for example that the watch button appears or that the card menu takes the right-click. A build that does nothing therefore fails instead of measuring as fast. The navigation line changes the address first, and the picker opened afterwards has to ask about the new video. The playback line checks that the stored progress covers the measured minute.

A pointer move within one card and a move onto another card are separate lines. Only the first has a limit per move. The second has the 5 ms limit for one call.

The popup and Settings get their stored settings before they open. Fixed replies stand in for the background, so the figures leave out the time a sleeping worker needs to start. A frame counts as painted when the message posted inside its animation frame arrives.

`running` waits until the page has sent its own load report and closes the setup page first, because an open Perchling page reads the state again after every change.
