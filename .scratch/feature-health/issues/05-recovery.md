# What proves a feature works again?

Type: grilling
Status: resolved
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 04

## Question

How can Perchling observe recovery when the warning itself stops the next button or shortcut from trying?

In the Music example, [button discovery](../../../src/site/features/music-actions/feature.ts) and [shortcut handling](../../../src/site/kit/music/quick.ts) can stop before either reads a healthy item. A successful item read clears the active failure. Successful checks of other jobs leave it in place.

For each [change in feature status](04-feature-status.md), decide what a later success, navigation, reload, or result from another tab proves. Include late reports, stale warnings, and the difference between active status and diagnostic history. Specify a recovery test for each case without replaying a user action.

## Answer

One newer success for the same capability in the affected tab clears its failure. A passing account check says nothing about item reads. A success in another tab cannot clear this tab's warning, even on the same account.

### How Perchling checks again

Keep read-only checks available even when a warning hides a button or blocks an action. Recheck the affected capability when a relevant item appears, the user tries a shortcut, or the page changes. Follow the [rules for automatic work](../../../docs/adr/0012-automatic-work-is-event-driven-scoped-and-paced.md). Never poll or replay an earlier action.

On navigation or reload, drop warnings that applied only to the old page. Keep those that still apply until a fresh check succeeds. Ignore late reports from the old page. Within the current page, use the order of the checks, regardless of when their results arrive. An older success cannot clear a newer failure, and an older failure cannot reopen a cleared warning.

Recalculate [feature status](04-feature-status.md) from the remaining failures. Restore available controls and update the popup, Settings, and badge. Remove obsolete notices quietly. Keep earlier failures in the session's diagnostic history, separate from active warnings.

### A fresh save

Finding the Save command again clears a warning about a missing command. If a save itself failed, let the user try again while that warning remains. Only a confirmed new save clears it.

For a new click or key press, verify the account and current target again. Restart the [playlist membership check](../../rebuild/spec/03-youtube-music.md#14-failures-and-breakage) before saving. Keep the [account change guard](../../rebuild/spec/03-youtube-music.md#2-accounts-and-private-windows) in force. A recovery check never writes anything.

### Acceptance cases

| Starting condition | What to verify |
|---|---|
| An unreadable Music header or YouTube card | The next readable item offers its own actions without a reload. The miss stays in diagnostics. No action targets the playing song or current video by mistake. |
| Playlist check marks are missing | A complete membership read in the affected tab restores the marks. An incomplete result, a successful account check, or a read in another tab leaves the warning in place. |
| Like and Add to queue are the only enabled actions and both commands are missing | On a new item, a read-only check confirms that the shared Like command is back. Restore its button and shortcut, show **Partly working** for Add to queue, and clear the badge if no other feature needs it. A successful check of the queue command restores **Working**. Neither check runs an action. |
| Save failed | Rediscovering Save permits a new attempt but sends nothing. A changed account or unreadable target blocks the write. A confirmed fresh save clears the warning while preserving the original failure in history. |
| Navigation or reload | A warning about a header unique to the previous page disappears. A shared failure that still applies remains until its own check passes. If the site previously failed to start, successful startup clears only that failure. |
| Results arrive out of order | Deliver a failure after a newer success, then test the reverse order with an older success. The newer result wins in both cases. A report from the previous page changes neither result. |
