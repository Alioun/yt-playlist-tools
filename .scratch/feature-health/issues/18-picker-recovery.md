# How should the picker recover when the song saves but the choice fails?

Type: grilling
Status: resolved
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 08, 17

## Question

Use the [picker evidence](17-picker-evidence.md) and [Music control rules](08-music-controls.md).

How should the user know which playlist contains the song, which playlist Perchling will use next time, and whether either result is still uncertain?

Start with the reproduced case on both sites. Pin a playlist, then choose the same row. What confirms that the intended destination is already set? Distinguish a quick-save destination, a shortcut assignment and a one-off save.

Decide what the checkbox, pin, success line and error mean together. Specify when Refresh helps, what Try again retries and what Undo can safely reverse. Cover an existing item, a newly saved item, a lost reply at each step, a rejected settings write and a choice changed in another tab. Never add a second copy, remove a pre-existing entry or silently replace a newer choice.

Include reopening the picker, a subsequent one-click save, a changed account and a private window. Apply the result to each affected site and distinguish local feedback from a shared feature warning.

## Answer

On YouTube and YouTube Music, show two results separately. Where is the item now? Where will the next one-click save or shortcut send it? For example, "Saved to A. One-click Save still uses B." Keep a confirmed save visible while the destination is unresolved.

### What the picker shows

| Mark | Meaning |
|---|---|
| Check mark | A current read or confirmed save shows the playlist holds the item. An empty box means confirmed absence. |
| `?` | Perchling could not read whether the playlist holds the item. |
| Pressed pin | The playlist is this account's quick-save playlist on this site. Hovering can reveal an unpressed pin. |
| Key | The playlist is assigned to a playlist shortcut on this account. |

These marks apply when the picker has a song or video. Show loading while a read is pending. Ignore older results that arrive after a newer read or save. Pinning changes only this site's quick-save playlist and never saves the item.

### Choosing a destination

In the destination chooser, selecting a checked row only assigns the destination. Say "Already in A" and offer no Undo for the existing entry. For an absent item, confirm the save before assigning the destination. A one-off save changes no setting. Only in that mode does unticking a checked row remove the item.

Confirm the playlist ID on the current account in the exact setting the user chose. Check YouTube's quick-save playlist, Music's quick-save playlist or the assignment of that specific live shortcut. In the [pin then pick reproduction](17-picker-evidence.md), the store reports `unchanged`. A verified match counts as success even when nothing changed. An old tab view, a matching name or a pin on a shortcut's row cannot confirm that assignment.

Guard every choice against a newer edit, including retries. If the item saved to A but another tab changed the destination to B, keep B and offer **Use A instead**. Check again on the press and require the setting still to match B when committing. If it changed again, show the current choice and stop. Never recreate a deleted shortcut.

### Lost replies and failed writes

**The save reply is lost.** Recheck membership. If the item is present, show "In A" without claiming who added it or offering Undo. Ask the user to finish the destination choice without another add. For a one-off save, membership settles the question. If the item is absent, offer **Try again** for the save.

**Membership stays unknown.** Recheck before any picker save, including a retry. Allow the add only after confirmed absence or proof that this site's save command rejects duplicates. Treat a duplicate refusal as "Already in A". Without either safeguard, show `?`, explain the duplicate risk and offer **Refresh**. Never replay a save automatically.

For all picker saves, this rule replaces the provisional permission to add on [YouTube](../../rebuild/spec/02-youtube.md#L577-L580) and [Music](../../rebuild/spec/03-youtube-music.md#L274-L281). Until [signed-in checks](../../rebuild/issues/25-live-checks.md#L29) verify duplicate rejection for the command on that site, require confirmed absence.

Selecting a row can start a check. It cannot bypass the safeguard while membership is loading or unreadable. This supersedes the [loading](../../rebuild/spec/02-youtube.md#L803) and [unreadable row](../../rebuild/spec/02-youtube.md#L820) instructions on YouTube and the corresponding [loading](../../rebuild/spec/03-youtube-music.md#L337) and [unreadable row](../../rebuild/spec/03-youtube-music.md#L342) instructions on Music.

**The settings reply is lost.** Read the stored choice immediately. A match completes the choice and closes the chooser normally. Otherwise keep it open. Show the verified destination or say "Couldn't verify the playlist for one-click Save." Name the shortcut instead for an assignment. While the setting remains unreadable, offer a read-only check. Once verified, distinguish an unchanged prior choice from a conflicting edit.

**The settings write is rejected.** Keep the picker open. Explain the specific refusal and show the current choice if verified. Offer **Try again** for the setting alone when the cause clears and the previous choice still holds. A conflicting edit requires the explicit switch. A failed pin must leave the item's result and any safe Undo available.

### Try again, Undo and Refresh

- **Try again** repeats only the failed step. Ignore overlapping presses. After a confirmed save, retrying the choice never sends an add.
- **Undo** needs the exact entry ID returned by the confirmed save. Never fall back to [removing by video ID](../../rebuild/spec/02-youtube.md#L719-L724) here. A missing or expired Undo does not invalidate a confirmed save. On success, clear every pending choice action for that save and leave settings alone. On failure, explain it and recheck membership before reporting the result. Never repeat a removal automatically.
- **Refresh** reads the playlist list, membership and current settings again. It never writes. Refreshing the list alone cannot resolve a stale choice.

A retry expires on close or a change of item, page or account. Closing alone lets an [in-flight pick](../../rebuild/spec/02-youtube.md#L835-L836) finish under the original account and consent without reopening the picker. Reopening reads membership and settings afresh and carries over no old error or retry.

### The next one-click save or key press

Use the verified destination. A verified empty setting follows the usual first-choice flow. If the account is verified but the destination remains uncertain, explain why and open a one-off picker. Wait for a selection and leave settings alone. If the picker is unavailable, explain the blocked press without guessing a destination.

### Accounts, consent and private windows

Stop pending steps on lost consent, lost access or an unverifiable account. If the account changes after the save, never claim the choice succeeded or offer the old account's Undo. Follow the [YouTube](../../rebuild/spec/02-youtube.md#L113) and [Music](../../rebuild/spec/03-youtube-music.md#L95-L100) account guards. A mismatch blocks account actions until the user reloads. Discard late results from the old account.

In a private window, allow a verified existing destination. Keep pins disabled and store no new quick-save or shortcut choice. Report the actual item result and explain that private windows do not keep the choice.

### Local feedback and feature status

An isolated lost reply, conflict or refusal stays on the row. Repetition alone changes no status, notice or badge. On Music, [no eligible YouTube tab for a lookup](../../rebuild/spec/03-youtube-music.md#L339-L348) is an expected limit even if every row shows `?`. Leave status unchanged. On each blocked press, explain how to open YouTube on the same account in the same kind of window, then refresh.

Only a confirmed shared failure changes [feature status](04-feature-status.md). Assess what the [enabled controls](08-music-controls.md) can still do. If a shared membership lookup fails but saving still works, loss of check marks alone means **Partly working**. If that failure prevents every safe picker save, count the picker key and any other save that depends on the picker as unavailable. Keep any working one-click save available. Only [newer matching evidence in that tab](05-recovery.md) clears a shared warning.

### Acceptance cases

Run each case on YouTube and on YouTube Music.

- **Pin then pick.** The user pins playlist A, which lacks the item, then selects A's row. The item saves once, the pin field reads A and the picker reports success with Undo for the new entry. No error appears.
- **Pin only.** Pinning A sets the quick-save playlist and saves nothing.
- **Checked row.** A already holds the item. Selecting A in a destination choice assigns A, adds nothing and offers no Undo.
- **Pending membership.** Select A before the read finishes without proof of duplicate rejection. Verify zero adds while waiting. Return an existing entry and verify the checked-row result.
- **Already set.** Shortcut 1 already uses A. Selecting A reads shortcut 1's field, finds A and reports success.
- **Wrong field.** The pin is on A and the user assigns shortcut 1 to A. Success needs shortcut 1's field to read A. The pin alone does not count.
- **Another tab.** The item saves to A while another tab sets the field to B. The picker keeps B, names it and offers to use A. If the field changes again before the press, the button shows the new value and writes nothing.
- **Lost add reply, present.** The recheck finds the item. The picker shows the check mark without "Added" or Undo, and finishing the choice adds nothing.
- **Lost add reply, unknown.** Without proof of duplicate rejection, show `?` and send no second add. Verify Refresh sends no write. After confirmed absence, two overlapping retry presses send one add.
- **Lost settings reply.** A verified match closes the chooser. A verified unchanged prior destination allows a choice-only retry. A newer edit requires an explicit switch. An unreadable setting allows only a recheck of the choice.
- **Rejected settings write.** The item stays saved. Try again repeats only the settings write. In a separate run, Undo removes only the new entry, clears Try again and leaves the setup unchanged. With no entry ID, keep the save confirmation and omit Undo.
- **Next press.** Check one-click Save and a shortcut after a conflict. Each uses its own verified setting. Repeat with an unverifiable destination and expect a one-off picker with no automatic save or setup change.
- **Reopen.** The user closes the picker after a failure and reopens it. Marks are fresh, and no earlier error or Try again remains.
- **Account change.** Switch accounts between save and choice. Verify no further write, success for the choice or Undo on the new account. Repeat after withdrawing consent.
- **Private window.** The save succeeds, the choice is not stored, pins stay disabled and no error appears.
- **Feature status.** Repeat an isolated refusal without changing status, notices or the badge. Then confirm a shared loss of check marks and verify the affected feature shows **Partly working** while saving still works.
- **Picker key alone.** Enable only the picker key in its feature. Force a confirmed shared lookup failure that leaves every row unreadable without proof of duplicate rejection. Verify zero adds and **Not working** for that feature. Restore readable membership and verify the key works again without replaying the save.
- **Music without a YouTube tab.** Start with a working picker key and no eligible YouTube tab. Leave every row unreadable without proof of duplicate rejection. Verify zero adds, the hint on each blocked press, **Working** status and no warning.
