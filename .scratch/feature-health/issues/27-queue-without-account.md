# Queue actions stop when the page names no account

Type: task
Status: needs-triage
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

Found by the installed acceptance check before 2.0. It can wait until after that release, because Perchling reports the failure and no playlist or setting is lost.

## What happens

When a signed-in page gives Perchling no account ID, every feature stops and reads **Not working**. That includes **Play next** and **Add to queue**, which change only the page's own queue and need no account.

## Cause

The background builds a tab's features from its account. Without one it sends the page no features to start.

## Work

1. Decide whether queue actions should run without a known account.
2. If they should, let the tab start the features that never save to a playlist, and keep the others at **Not working**.
3. Change the `04-5` cases in `tools/fixtures/installed-acceptance`, which expect every feature to stop.
