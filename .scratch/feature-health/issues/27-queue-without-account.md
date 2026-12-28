# Queue actions stop when the page names no account

Type: task
Status: needs-triage
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

Found by the installed acceptance check before 2.0. The fix waits until after that release, because Perchling reports the failure and no playlist or setting is lost.

## What happens

When a signed-in page gives Perchling no account ID, every feature stops and reads **Not working**. That includes the queue actions on YouTube Music and the queue button on YouTube, which change only the page's own queue.

[Feature status](04-feature-status.md) requires the opposite in its case "Unknown account": writes to a playlist stop, and queue actions that need no account stay available.

## Cause

The background builds a tab's features from its account. Without one it sends the page no features to start.

## Work

1. Let a tab without a known account start the features that can change the queue. Keep every write to a playlist or library blocked there.
2. Rate each feature by what still works. Quick actions with **Add to queue** and **Save** enabled is then **Partly working**.
3. Remove the `knownGap` markers from the case `04-5 queue actions without an account` in `tools/fixtures/installed-acceptance`, and add a case for the queue button on YouTube.
