# One-click Save stops when the playlist list can't be read

Type: task
Status: needs-triage
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

Found by the installed acceptance check and the reviews before 2.0. It can wait until after that release, because no playlist or setting is lost.

## What happens

YouTube Music or YouTube answers the playlist list request for the right account, but Perchling can't read the list. One-click Save and playlist shortcuts then report "Couldn't save" and write nothing. [YT-ADD-07](../../rebuild/spec/02-youtube.md) and [YM-SAVE-7](../../rebuild/spec/03-youtube-music.md) say an explicit save goes ahead. Both rules are provisional.

## Cause

The page reports `unavailable` for an unreadable list and also for an account it couldn't verify. The background can't tell the two apart, so it refuses both.

## Work

1. Decide whether the provisional rule stands.
2. If it does, give the unreadable list its own answer, sent only after the account check passed.
3. Check the message, which can name the playlist as "a playlist that's no longer available", and Quick actions' status, which reads **Partly working** although one-click Save can't save.

The case `08-4 unreadable playlist list` in `tools/fixtures/installed-acceptance` asserts today's refusal and changes with this ticket.
