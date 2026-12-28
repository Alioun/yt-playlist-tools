# Automatic gathering can miss a tab on a slow computer

Type: task
Status: needs-triage
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

Found by the installed acceptance check and the reviews before 2.0. It can wait until after that release, because no playlist or setting is lost.

## What happens

A background tab that should count for automatic gathering is left out until its next page load.

## Cause

`seen` in `src/background/tabs/tabs.ts` gives a tab's first message two seconds. When a slow computer needs longer, the page asks again with a recovery message. The `tab.hello` handler in `src/background/adapters/tabs.ts` answers that message without calling `onSeen`, which automatic gathering listens to.

## Work

Let the first answered message of a page load reach automatic gathering once, also when it is a recovery message. Add a test with a first message that runs into the limit.
