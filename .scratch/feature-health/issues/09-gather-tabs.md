# When should Gather share a failure across tabs?

Type: grilling
Status: resolved
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 04

## Question

When should a failure in one tab stop Gather from using a destination in another tab on the same account?

Apply the [shared status rules](04-feature-status.md) to a shared player failure and to failed queue or playlist jobs. Include two tabs that disagree, a failed Undo followed by a new gather, and an automatic retry. Keep accounts and private windows separate.

Decide which tab supplies the evidence for each destination and how Perchling can observe recovery without repeating a write.

## What happens today

[Gather checks the first known YouTube tab](../../../src/background/compose/gather.ts#L72-L114) before it knows which tab will do the work. The [status calculation](../../../src/background/monitor/derive.ts#L118-L139) can block playlist additions after a failed Undo. The [existing Gather rule](../../rebuild/spec/02-youtube.md#L1656-L1660) treats loss of the player as a full failure even when another destination works.

An offline test of [batch recording](../../../src/background/add-flow/add-flow.ts#L338-L372) found a gap in automatic retries. When YouTube refused both videos and no tabs closed, Perchling remembered neither refusal. When YouTube accepted one video and refused the other, Perchling remembered the refusal. The next automatic selection can include refused videos if there was nothing to undo.

## Answer

Rate Gather by the destinations the user can use. When one becomes unavailable but another works, show **Partly working** in the popup and Settings. Name the lost destination and keep the user's selection. Let the user choose another destination. Show **Not working** only when none works. This replaces the player exception in [Gather status](../../rebuild/spec/04-features-accounts-data.md#L1089-L1092). Follow the [shared notice and badge rules](04-feature-status.md#status-and-notices).

### Which tab counts

Use the destination that will do the work. [Source tabs](../../rebuild/spec/02-youtube.md#L1442-L1461) supply the videos. Never wake them to test a destination. Explain a failed attempt and leave unconfirmed sources open. An individual refusal or a missing prerequisite such as sign-in cannot establish a shared failure.

- **Player.** Count one miss per new player tab that fails to show the list within ten seconds. Two consecutive misses share a player warning across windows for the same verified account and privacy context. Keep manual attempts available. One newer confirmed list in that context resets the count and clears the warning. A queue success and a late failure from an earlier attempt change nothing.
- **Player without a verified account.** Count and warn only in the originating window and privacy context. Start fresh on an account change. Never combine these misses with another window's or account's results.
- **Queue.** Check the newly opened destination independently, even if an older tab failed. Verify the first video loaded and, for a longer list, confirm every remaining video in that tab's queue before closing any sources. A single video needs no queue command and proves nothing about that command. Keep the [existing rule for more than 50 videos](../../rebuild/spec/02-youtube.md#L1487-L1490). Report that switch and assess the queue. A player failure alone never triggers a switch.
- **Playlist.** Verify the intended account, playlist and privacy context. If a tab cannot serve the request, another eligible tab may take over only before any write could have reached YouTube. Repeat the account and membership checks there. Once delivery is possible, stop on uncertainty. Never resend the batch through another tab. A healthy alternative keeps the destination usable without clearing the first tab's failure.

Apply the [recovery rules](05-recovery.md) to each tab's own capabilities. A read-only check can establish that a command is back. Only a confirmed use clears a warning about the write itself. Never open a player or send a write to test recovery.

### Playlist retries and Undo

Keep the [existing automatic limits](../../rebuild/spec/02-youtube.md#L1579-L1593). Automatic gathering never runs in private windows. Keep private manual Undo records in memory only.

- **Before a write.** Reconsider eligible videos at the next normal automatic trigger. Respect the 60-second account pause after a rate limit and the per-window pace. Verify the same account and playlist and read membership again. Skip each video YouTube refused for that account for the rest of the session, even when every video failed. A missing or full playlist still needs attention.
- **Lost reply after possible delivery.** This overrides the automatic retry rule for no answer. Keep the affected tabs open for review, even on later triggers. Check membership without writing and tell the user which videos are present, absent or still unverified. Require a fresh user action before adding or closing them. On Try again, recheck the affected videos against the original account and playlist. Add only confirmed absences. Close eligible sources only after confirming membership and checking that the tabs still show the same videos. Never claim an existing entry for Undo on membership evidence alone.
- **Undo unavailable.** Keep additions available. Show **Partly working** and name the loss of Undo without a one-time notice or badge for that loss. Explain every failed attempt. On a fresh Undo, verify the original account and playlist and remove only outstanding entries the gather added. Reopen only tabs the gather actually closed, once, after all removals succeed. A new addition cannot clear an Undo failure.

### Acceptance cases

1. Miss once in each of two windows on the same account. Verify a shared player warning and working queue. Confirm a fresh player gather and deliver an older failure late. The warning stays cleared. Repeat across accounts, across normal and private windows and in two signed-out windows. Split misses never combine across those boundaries.
2. Fail a queue addition in one tab. A new queue that confirms only part of its list closes nothing. A later complete queue can close eligible sources without clearing the first tab's failure.
3. Reject the first playlist tab before dispatch. A verified second tab can complete the batch once. Change the account or playlist and verify no write. Lose a reply after dispatch and verify no second send or automatic closure, even when a later read finds the video.
4. Fail before dispatch and trigger automatic gathering during the cooldown, then after it. Only the later eligible run can proceed. Refuse an entire batch and verify the next automatic run skips those videos while still gathering eligible new ones.
5. Fail Undo after one removal. Confirm a new gather can add videos while Undo remains impaired. Retry the original Undo, verify no repeated removal and reopen the closed tabs once.
