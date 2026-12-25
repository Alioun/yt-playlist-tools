# What can Perchling verify about a playing YouTube queue?

Type: research
Status: resolved
Labels: wayfinder:research
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

## Question

For [YouTube queues after 2.0](../map.md#youtube-queues-after-20), trace how Perchling identifies a playing tab, its queue and the current entry. What distinguishes a queue from a playlist or a single video? Can it read the full order, duplicate entries and playback position, confirm an addition to that tab and restore the same entry paused?

Compare the [thumbnail button](../../rebuild/spec/02-youtube.md#L1166-L1196), Gather and the [browser menu](../../rebuild/spec/02-youtube.md#L1397-L1405). What can Firefox and Chromium provide about a YouTube link on an unrelated site without reading that page? What survives browser restart or native tab restoration?

Separate tested behavior from proposals. Name missing evidence and safe checks for both browsers. Use repository sources and offline examples. Keep real accounts, queues and browsing data untouched.

## Answer

The [queue investigation](https://github.com/Alioun/yt-playlist-tools/blob/161b5fead3de9559813bb9c099db5cd62eb69817/.scratch/feature-health/research/youtube-queue-evidence.md) found that each command already has a destination tab. The thumbnail button uses its own tab and Gather opens a new one. Neither finds a queue playing elsewhere.

The [queue reader](../../../src/page/parsers/www-queue.ts#L30-L49) recognizes YouTube's temporary `TLPQ` lists. Offline tests distinguish repeated videos by their entry IDs and confirm a new addition within one queue. The player reports time by video ID. If the same video plays twice, Perchling must associate that time with the right occurrence in the saved order.

Firefox and Chromium can provide the clicked link's address through the browser menu without reading the surrounding page. The [current menu](../../../src/background/compose/any-tab.ts#L247-L254) only offers playlist actions on YouTube. Test link recognition and the choice of a playing tab in both browsers.

In [recorded Chrome tests](../../../docs/research/gathertube/youtube-queue-80-100-log.txt#L7-L16), reloading lost the queue. The [long queue test](https://github.com/Alioun/yt-playlist-tools/blob/7c6753aa015d047a904634d0c72c23014e43d02e/docs/research/youtube-queue-undo.md#L171-L175) exposed only 200 of 250 entries at the start. A saved tab address cannot guarantee recovery. Check that the saved order is complete, including a playing video outside the list. Rebuilding the queue at the right entry and time without starting playback remains unproven in both browsers.
