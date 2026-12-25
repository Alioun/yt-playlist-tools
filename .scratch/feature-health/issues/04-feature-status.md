# When should a failure change feature status?

Type: grilling
Status: resolved
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 02

## Question

What evidence justifies **Partly working** or **Not working** after Perchling has ruled out a failure confined to one item?

Use the [review of failures across features](02-failure-scope.md) to distinguish repeated reads of the same item from failures across different items. Compare one lost action, an unavailable optional capability, a missing shared dependency, and a site that cannot start. Account checks must still prevent writes to the wrong account.

For each case, settle which actions stay usable and which notices, status lines, and badges the user sees. Include a Music header that fails before any interaction and a YouTube card that fails on a key press.

## Answer

Unreadable items alone never change feature status, regardless of how often the same item or different items fail. Perchling needs separate evidence of a shared failure. For example, a check can establish that a required page control is missing or that a shared command has no usable route.

Record item failures in diagnostics. Skip the unreadable item and keep trying other items. A failed click or key press gets an explanation every time. Never redirect the action to the current video or playing song.

### Status and notices

Assess each enabled feature in the affected tab. Count only actions the user enabled. If a fallback succeeds, the action still works.

| What the failure prevents | Feature status | What the user sees |
|---|---|---|
| Only the attempt on that item | Unchanged | No new feature warning, notice, or badge. |
| An optional capability, while the feature still works | Partly working | The popup and Settings name the loss. No in-page notice or badge. |
| An enabled action, while another enabled action still works | Partly working | The popup and Settings name the lost action. Show a one-time notice. No badge. |
| Every enabled action | Not working | The popup and Settings explain the failure. Show a one-time notice and the tab's amber `!` badge. |

Hide only unavailable buttons. Keep shortcuts active so each press can explain an unavailable action. Follow the [existing notice and badge rules](../../rebuild/spec/04-features-accounts-data.md#53-where-it-shows). Show the notice once per feature and site per browser session, when the feature would act in a visible tab outside fullscreen.

### Acceptance cases

- **Music header.** An automatic scan rejects a header before any interaction. Quick actions and Quick-action shortcuts keep their status. No notice interrupts the user. Both still work on the next readable song.
- **YouTube card.** A playlist shortcut targets an unreadable card. Explain the failure and save nothing. Repeat on the same card and on several others. With no separate evidence of a shared failure, the next readable card still works without a reload.
- **Optional capability.** Playlist check marks disappear, but saving still works. Show **Partly working** and name the missing check marks.
- **Shared command.** Like loses its only usable route. If Add to queue still works, keep it available and show **Partly working**. If Like was the only enabled action, show **Not working**.
- **Unknown account.** Block writes that require a verified account. Keep account-independent queue actions available. Assess each feature by what remains usable.
- **Site startup.** If the site core cannot start, every enabled feature that depends on it is **Not working** in that tab. Other tabs keep their own status. The popup, Settings, and badge must still communicate the failure if the page cannot show a notice.
