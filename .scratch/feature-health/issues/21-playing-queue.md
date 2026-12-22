# How should a video reach the YouTube queue already playing?

Type: grilling
Status: resolved
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 20

## Question

The user wants to [add to queue](../../../GLOSSARY.md#queue) from a YouTube video card or watch page in any tab or window. On other websites, the user wants the browser menu on a recognizable YouTube link. The selected video goes last without interrupting playback or taking focus.

Use the [queue evidence](20-youtube-queue-evidence.md) to decide which destinations qualify. How should Perchling choose when several tabs are playing, the player is paused, or the current video has no queue yet? When should it ask the user to choose? Cover signed-out use, different accounts and private windows. Distinguish this action from the local thumbnail button, [Gather](09-gather-tabs.md) and YouTube Music.

Which links qualify without reading the surrounding website? What happens if a card changes, the destination closes or its queue changes before the command arrives?

Define what confirms one addition, where the user sees the result and when Undo is safe. Test an existing copy of the video, two rapid presses and a lost reply. How can Perchling avoid adding twice or removing an earlier copy?

## Answer

After 2.0, **Add to playing queue** puts the selected video last in one YouTube queue, even in another window. Keep focus where the user acted. Leave the playing video, position and playback state alone. Never close a tab. [Gather](09-gather-tabs.md), YouTube Music and [restoring a queue after restart](22-restore-queue.md) remain separate.

### Where the user starts

- **On YouTube.** Give the [existing Perchling thumbnail button](../../rebuild/spec/02-youtube.md#210-the-thumbnail-add-to-queue-button) this new target and offer the same action on watch pages. Keep the existing setting, leave it off where disabled and explain the change on upgrade. Keep the button visible and distinguishable by position and label even beside YouTube's own **Add to queue**. Leave native controls alone. Move the old local behavior to **Add to queue in this tab** in Perchling's card and watch-page menus.
- **On other sites.** Offer a separate, opt-in browser menu action on direct YouTube video links. Use only the clicked link address to identify the video. Never read or inject into the surrounding site, follow redirects or request access to it. Keep [playlist saves](../../rebuild/spec/02-youtube.md#215-save-from-the-browsers-menu) separate. On Chrome, release the optional menu permission only when both features are off.
- **Links.** Accept direct HTTPS watch, Shorts, live and embed paths on `youtube.com`, `www.youtube.com` and `m.youtube.com`, plus `youtu.be` video links. Require one unambiguous valid video ID. Ignore timestamps, playlist context and tracking parameters. Reject conflicting IDs, lookalike hosts, redirects, playlist-only links and YouTube Music. If a browser shows the menu on a broader match, validate again on click and send nothing for an invalid link.

### Choose the destination

On demand, check eligible YouTube tabs across windows in the same browser profile. Respect consent, site access and [private-window rules](../../rebuild/spec/04-features-accounts-data.md#27-private-windows-and-containers). Never cross a normal, private or container boundary, even for the same account. Verify the boundary for this request without storing container IDs. Leave frozen and discarded tabs alone.

From YouTube, require the same verified account or the same verified signed-out session. From another site, use the sole verified account or signed-out session with eligible players. If several qualify, ask in the popup before choosing a player. Never infer a YouTube account from the other site. Stop if the required match cannot be verified.

Check the actual player and [temporary YouTube queue](20-youtube-queue-evidence.md). Muted playback counts. Sound, focus and recency alone prove nothing. Exclude saved playlists, mixes, Gather's Untitled List, ads and casting. A real queue created by Gather qualifies like any other queue.

| What the chosen account or session has | Action |
|---|---|
| One playing queue | Use it even if other queues are paused or standalone videos are playing. |
| Several playing queues | Ask which playing queue to use. |
| No playing queue, but at least one paused queue | Ask even for a lone paused queue. Include eligible playing standalone videos as new queue choices. Leave a paused queue paused. |
| Only playing standalone videos | Start a queue automatically for one eligible player. For several, ask which to use. |
| No eligible destination | Explain how to start a queue. On YouTube, offer the local menu action. Never open a tab or start playback automatically. |

If another possible player in the same context does not answer, explain the gap and ask before using even a lone verified destination. Never send to the silent tab. If none can be verified, offer a read-only recheck. Identify choices by current video, playback state and window or tab, with account context when needed. Cancel sends nothing.

Only offer a new queue where tests prove that the current video continues without a jump and the selected video comes next. Prove this separately for ordinary watch players, miniplayers, live streams and Shorts in each browser. An unproven player cannot start a queue. Explain the limitation instead of switching to a local add.

### Send once

The [current add job](../../../src/shared/contracts/jobs.ts#L37-L38) names only the video. For this action, keep the selected video and the chosen tab, document, account or session and queue together. For a new queue, bind the request to the standalone player and current video. Recheck before sending, including after a choice or a wait behind another edit.

- If the source card was recycled, the source watch page changed videos, either tab closed or the destination lost eligibility, stop and explain. Stop on a changed account, session or queue, even in the same tab. Never redirect a pending request. If the destination queue simply advanced or gained other videos, recheck the latest order and add at its current end.
- For the current video, say **Now playing**, even when it sits outside the list. For another existing copy, say **Already in queue**. Offer **Add again** in either case. When a partial queue hides possible copies, explain the risk and require **Add anyway**. Each choice authorizes one new copy only.
- Combine rapid repeat presses for the same request, including while a choice or confirmation is pending. Serialize competing edits to the same queue and recheck for duplicates before each send. Never resend automatically.

### What the user sees

On YouTube, show choices, results and any safe Undo where the user acted. For external links, offer a separate notification opt-in when enabling the menu. This changes the [2.0 notification rule](../../rebuild/spec/06-architecture.md#L617) only for the follow-up release. Give a generic result or a prompt to open Perchling, without titles, links or account details. Use the source tab's badge instead when notifications are unavailable or declined, and always in private windows. Keep external choices, details and Undo in the popup for that context. Keep private activity in memory only.

| Evidence | Result |
|---|---|
| YouTube confirms this request added the selected video and identifies its new entry in the intended queue | Show **Added to queue**. For a newly created queue, also verify the new list belongs to the chosen player. |
| The reply is lost but a fresh read finds the video in the same queue | Say the video is in the queue. Even one new copy alone cannot prove who added it. Offer no Undo. If the requested addition is uncertain, apply the next row too. |
| The request may have arrived but the outcome remains unclear | Say **Sent, not confirmed**. Offer a read-only recheck of the same queue. Allow another send only after resolving the outcome or explicit acceptance of the duplicate risk. |
| The command was never sent or YouTube definitively refused it | Explain the failure. Allow a fresh request after the user corrects the problem. |

An earlier copy alone cannot confirm a requested repeat. Preserve uncertainty about that repeat. Opening a miniplayer proves nothing. These rules narrow the [current confirmation fallback](../../../src/page/gateway/www-queue.ts#L310-L347) for cross-tab actions.

Offer **Undo** only for the exact new entry proven to belong to this request and known never to have started playing. Recheck the original context, tab, document, queue and entry immediately before removal. If any proof is missing, leave the queue alone. Remove by [queue and entry ID](../../../src/page/gateway/www-queue.ts#L354-L401), never by video ID. Confirm removal in the same queue. Keep earlier copies and playback intact.

### Acceptance cases

Run these checks in Firefox and Chromium, signed in and signed out. The [offline evidence](20-youtube-queue-evidence.md) covers a known destination. Cross-window routing, external links and uninterrupted queue creation still need browser proof.

1. Exercise every destination row across tabs and windows. Include a muted player, a silent tab, a paused queue beside a live player, a miniplayer, Shorts and each excluded player. Check focus, playback continuity, order and cancellation.
2. Test the upgrade with the button on and off, native controls present and absent, and the local menu. Try every supported link form and rejected case. Verify no access to the other page. Test notifications granted, denied and unavailable, including badge and popup feedback.
3. Switch accounts, containers and private contexts. Revoke access during selection. Verify no unauthorized action, disclosure or private history. Test the external account choice and a missing session match.
4. Recycle a card, navigate, close the destination, replace its queue and advance within it while an edit waits. Add a different video concurrently. Verify only the valid requests reach the intended end.
5. Test rapid presses, existing copies, the current video outside the list and a partial long queue. Lose the reply with zero, one and several matching entries. Count sends and verify the recheck writes nothing. Try Undo after playback starts, after reordering and after another queue reuses the entry ID. Only the proven unplayed copy can disappear.
