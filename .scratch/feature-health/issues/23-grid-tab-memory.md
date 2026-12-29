# Bring the channel-grid tab back under 5 MB in Chrome

Type: task
Status: ready-for-agent
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

## Task

After 2.0.0 ships, bring the YouTube tab on a channel grid under the [running-cost check's](../../rebuild/spec/07-quality.md#768-running-cost) memory limit. In Chrome it ends the 15-minute session 5.4 to 5.5 MB above the run without Perchling, and the limit is 5 MB. Version 2.0.0 ships with an exception for this tab alone. The next release has none.

## What the measurements show

The figures come from Chrome's own footprint, private memory plus swap, on the Linux reference machine.

| Session | Tab on the channel grid |
| --- | --- |
| Without Perchling | 26.2 MB |
| With Perchling | 31.6 and 31.7 MB |
| Perchling, tabs skip the lookup in Chrome's text catalogue | 31.2 and 31.3 MB |
| Perchling, auto-add and watch-button files left empty | 31.4 and 31.5 MB |
| Both changes | 31.1 MB |

- About 1.5 MB is garbage that Chrome leaves uncollected in the quiet test tab. After a forced collection the tab is about 3.9 MB over.
- The two saves add about 1.5 MB of heap. Machine code for 334 functions takes 290 KB of it and script sources take 331 KB. No single module dominates.
- The save message on the page costs about 0.5 MB while it is fresh and 0.3 MB after 25 seconds. Its font, weight and animation make no difference.

## Where to start

1. Register the auto-add and watch-button files only for watch pages. YouTube changes pages without a reload, so a tab that opens a video later must still get them.
2. Give the page scripts only the texts they use, so that a tab never loads the whole catalogue through `i18n.getMessage`. Every language must keep its fallback.

Both together leave about 4.9 MB, which is too close to the limit to pass reliably. Find a further saving, or measure on the real site whether Chrome collects the garbage there.

## Done when

- The full session passes the 5 MB limit for every tab in Chrome in two runs in a row.
- The recovery checks and the case for in-page navigation pass in both browsers.
- The exception Q-PERF-68 is removed from the spec and from the [launch checks](16-launch-checks.md).
