# Bring Firefox's tabs under the 5 MB memory limit

Type: task
Status: ready-for-agent
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

## Task

After 2.0.0 ships, bring every YouTube and YouTube Music tab in Firefox under the [running-cost check's](../../rebuild/spec/07-quality.md#768-running-cost) memory limit of 5 MB. Version 2.0.0 ships with an exception of up to 7.5 MB, [Q-PERF-69](../../rebuild/spec/07-quality.md#768-running-cost). The next release has none. Chrome's channel-grid tab has [its own ticket](23-grid-tab-memory.md).

## What the measurements show

Each figure is a tab's memory at the end of the 15-minute session, above the same tab without Perchling. It counts private memory plus swap on the Linux reference machine, on test pages that stand in for YouTube.

| Session | Commit | Playing video | YouTube Music | Channel grid |
| --- | --- | --- | --- | --- |
| t9 | `4e2a442b7` | 5.1 MB | 6.4 MB | 5.0 MB |
| t10 | `dc87d48dc` | 7.1 MB | 6.7 MB | 5.1 MB |
| t11 | `523318022` | 5.3 MB | 6.4 MB | 5.1 MB |
| t12 | `7d3beebab` | 5.2 MB | 6.5 MB | 5.1 MB |
| t13 | `7d3beebab` | 6.3 MB | 6.7 MB | 5.2 MB |

- The Music tab is over by about the same amount every time. The playing video's tab varies by 2 MB between sessions of nearly the same code.
- Compiled code was a large part before the savings in 2.0. Firefox held 2.1 MB of it for reading a long video's progress and 1 to 2 MB for checking messages.
- Drawing the toast without Svelte saved 0.5 MB in each tab.

## Where to start

1. Take a memory report of the Music tab at the end of a session and list what its extra 6.5 MB holds. It is the most repeatable case.
2. Compare two sessions of one build for the playing video's tab, and find what differs between 5 and 7 MB.
3. Check the savings that ticket 23 names. They change what every tab loads, so they may help Firefox too.

## Done when

- The full session passes the 5 MB limit for every tab in Firefox in two runs in a row.
- The recovery checks and the case for in-page navigation pass in both browsers.
- The exception Q-PERF-69 is removed from the spec and from the [launch checks](16-launch-checks.md).
