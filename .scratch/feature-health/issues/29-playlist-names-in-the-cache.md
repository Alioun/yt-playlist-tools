# A save can call an existing playlist "no longer available"

Type: task
Status: needs-triage
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

Found by the installed acceptance check before 2.0. The common case is fixed in 2.0: a save names its playlist from the list YouTube sends just before it. What is left is rare and can wait until after that release.

## What happens

YouTube's playlist list can't be read, and Perchling has no cached list either. The save still works, and the message then says it went to "a playlist that's no longer available".

## Cause

- The [storage rules](../../rebuild/spec/04-features-accounts-data.md#45-caches-and-expiry) (DATA-20) say every read of the playlist list refreshes the cache. Today only Perchling's own pages and the picker's refresh do.
- The [rules for save messages](../../rebuild/spec/02-youtube.md) (YT-ADD-18) use one text for a deleted playlist and for one whose name is unknown.

## Work

1. Let the playlist list that a save or a picker reads refresh the cache, with no write when nothing changed.
2. Give a playlist with an unknown name its own text, and keep "no longer available" for one YouTube says is gone.
