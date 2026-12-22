# What can Perchling verify about a playing YouTube queue?

Type: research
Status: claimed
Labels: wayfinder:research
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

## Question

For [YouTube queues after 2.0](../map.md#youtube-queues-after-20), trace how Perchling identifies a playing tab, its queue and the current entry. What distinguishes a queue from a playlist or a single video? Can it read the full order, duplicate entries and playback position, confirm an addition to that tab and restore the same entry paused?

Compare the [thumbnail button](../../rebuild/spec/02-youtube.md#L1166-L1196), Gather and the [browser menu](../../rebuild/spec/02-youtube.md#L1397-L1405). What can Firefox and Chromium provide about a YouTube link on an unrelated site without reading that page? What survives browser restart or native tab restoration?

Separate tested behavior from proposals. Name missing evidence and safe checks for both browsers. Use repository sources and offline examples. Keep real accounts, queues and browsing data untouched.
