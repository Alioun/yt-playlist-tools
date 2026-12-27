# A permission change can delay the features in a tab that is just opening

Type: task
Status: needs-triage
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

Found by the installed acceptance check and the reviews before 2.0. It can wait until after that release, because no playlist or setting is lost.

## What happens

The user changes site access while a tab waits for its first answer from the background. If the tab is then hidden, its features start only when the user comes back to it.

## Cause

The access message in `src/site/core/extlink.ts` replaces the pending first message. A hidden tab doesn't repeat it.

## Work

Leave a pending first message alone when the access message still lists the tab's site.
