# Synced chunks are removed only once nothing can still need them

A document too large for one `storage.sync` item is split into chunks (SYNC-18). The base item `s:<document>` holds a pointer naming the document's generation and its chunk count, and the chunks are `s:<document>@<gen>.<i>`. Rewriting the document writes a new pointer and new chunks in one `set()` call. The old generation's chunks stay behind, and they count against the 96 KiB budget until someone removes them (SYNC-14). SYNC-27 allows cleanup but never said which chunks are safe to remove. This is that rule.

A browser removes a chunk key only when every one of these holds:

- **It parses as a chunk of a known document key.** Anything else, including keys a newer version of the extension wrote, is left alone.
- **The document's base no longer points at that generation, and that generation is older than the base.** The base is a pointer to a different generation, a single-item document, or a tombstone. A base that is missing or `null` doesn't count, because another browser's chunks can arrive before its pointer does (SYNC-13). For the same reason, the chunks' own generation must read whole and lose to the base under SYNC-11's order. A newer generation is a rewrite whose pointer hasn't arrived yet.
- **The base's current form is complete and supported here.** A pointer's own chunks have all arrived, and the document isn't a newer version (SYNC-23). Until then a reader might still be assembling it, so nothing of that document is touched.
- **This browser doesn't hold that generation.** A pending push writes only the document's local generation, so it never needs another generation's chunks. The base's generation already stays under the second condition. The local generation stays too, because a browser that hasn't received a newer base yet still holds it as its current copy.

Removal follows SYNC-27's pacing. It runs in the cleanup opportunity of an automatic receive or start pass, after any push, as a separate `remove()` call that takes its own 5 s mutation slot. A pass whose push is refused because the copy is full takes the cleanup opportunity instead, since a removal only frees room. The next pass plans the push again against the smaller copy. A push and a removal never share one call. The browser reads the synced copy again just before the call and drops any key whose conditions no longer hold. Expired tombstones already use this opportunity (SYNC-12), and both kinds of keys can go in the same `remove()`.

Any browser that syncs may clean, and two browsers removing the same keys converge, because removing a missing key changes nothing. A browser never counts planned cleanup as free room: only a fresh read that confirms the removal changes the occupancy it admits writes against (SYNC-14).

## Considered options

- **Remove the old chunks in the same call that writes the new generation.** One call would keep the copy tidy, but SYNC-27 forbids a set plus a remove in one opportunity. A browser that has the new pointer but not yet the new chunks would also lose the only complete copy it could read.
- **Only the browser that wrote a generation removes its chunks.** That browser may never run again, so its leftovers would stay for good. Tracking authorship would also need a new field in every pointer.
- **Remove every chunk the current pointer doesn't name, base or no base.** This breaks a write in flight from another browser, whose chunks can land before its pointer.
- **Skip every chunk of a document this browser has a pending push for.** A browser whose edit of a large filter was refused as full could then never remove that filter's dead chunks, and those were what filled the copy. It stayed full until Clear all data. The pending push needs only its own generation, so keeping that one is enough.
- **Never remove chunks, and rely on the budget refusing writes.** The copy would fill with dead chunks after enough rewrites of a large filter, and users would see "Synced settings are full" for data that is gone.

## Consequences

- A rewritten large filter frees its old room one cleanup opportunity after the new generation fully arrives, which is at least 5 s after the push.
- A browser whose copy already filled with dead chunks recovers on its own. Its refused edit stays pending, the next pass removes the dead chunks, and a later pass pushes the edit, at least 5 s after the removal.
- Orphan chunks whose base never arrives are never removed by this rule. Neither is a generation that can't be read whole, or one newer than its base. They stay counted, and Clear all data removes them (DATA-40).
- The rule needs no new stored state. Each condition is checked against the local copy and a fresh read of the synced copy.
- `planSupersededChunkCleanup` in `src/background/store/tombstone-expiry.ts` implements this rule. The writer's cleanup turn runs it beside `planSyncTombstoneCleanup` and sends both plans' keys in one `remove()`. When the fresh read differs from what the plans saw, the turn skips the call, and the next pass plans again.
