# Which Music controls count as available?

Type: grilling
Status: resolved
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 04

## Question

How should Perchling assess Quick actions and Quick-action shortcuts when the enabled controls use different jobs?

Apply the [shared status rules](04-feature-status.md) to a setup with only player-bar Save or the picker key. Repeat the check with Like enabled and unavailable. Decide how each control affects status and what the user can still do.

Play next and Add to queue insert a new item or move an existing entry. Decide what remains available when only one operation fails. Include a test for each type of item.

## Answer

Assess **Quick actions** and **Quick-action shortcuts** separately in each Music tab. Count each [enabled button or assigned key](../../rebuild/spec/03-youtube-music.md#1-features-switches-and-settings) in its own feature. Player-bar Save counts even when row Save is off. The playlist picker key counts even when the quick-save key is clear. Undo and shortcuts belonging to other features never count.

### How to rate a feature

Apply the [shared status rules](04-feature-status.md) to confirmed failures that affect enabled controls. Keep every use that still works. A control can support several targets or operations. Show **Working** when all configured uses and their optional capabilities work.

| What the failure prevents | What the user sees |
|---|---|
| One use of a control that still works elsewhere, or an optional capability such as playlist check marks | **Partly working**. Name the loss in the popup and Settings. No in-page notice. |
| An entire enabled button or assigned key while another control works | **Partly working**. Name the control and show the one-time notice. |
| Every use of every configured control | **Not working**. Explain the loss, show the one-time notice and set the tab's amber badge. |

Hide only the affected buttons or button parts. Keep assigned keys active to explain every failed press. A failed click also gets an explanation. Ordinary restrictions such as an ad, a hidden player bar, signing out or [casting](../../rebuild/spec/03-youtube-music.md#15-casting) keep their existing behavior. They do not prove breakage. Neither does a missing command on one item.

### Save and Like

- [Save on the player bar](../../rebuild/spec/03-youtube-music.md#16-the-player-bar-and-the-wiz-miniplayer) needs a place to draw, a verified playing song and a safe way to save. A failure to read rows alone leaves it working. If Perchling loses its place beside the player's Like button when it should be visible, only the bar loses Save.
- The [picker key](../../rebuild/spec/03-youtube-music.md#10-the-playlist-picker) must let the user choose a playlist and save. Opening an unusable picker does not count. Keep the key working on a verified playing song when pointed items fail across the tab. Keep it working on eligible pointed items when only the playing song is unavailable. Never redirect a failed pointed action to the playing song.
- If the picker fails, keep [one-click Save](../../rebuild/spec/03-youtube-music.md#9-save-to-playlist) for a verified quick-save playlist and hide the arrow. The assigned picker key loses its entire function. Without a quick-save playlist, Save needs the picker. Never choose a different playlist automatically.
- A shared failure of the Like command affects only enabled Like controls. An unverifiable account blocks every action that needs it, including both ways to save. Keep independent queue operations available.

### Play next and Add to queue

For each action, decide whether the target calls for an [insert](../../rebuild/spec/03-youtube-music.md#6-play-next-and-add-to-queue) or a [move](../../rebuild/spec/03-youtube-music.md#7-moving-queued-items) before blocking the action. Use the same rule for buttons and keys.

- On a row, card or eligible header, insert using the verified command for that action. Apply the [episode rules](03-music-recognition.md). A shortcut on the playing song also inserts a copy when supported. Keep both buttons off the playing entry.
- On a waiting entry in the user's queue, verify the entry and destination. Move that entry once, even without an insert command. Never insert a copy instead. Preserve the existing hints for an entry already in position and for autoplay suggestions.
- If only one operation fails across the tab, name that operation and the affected actions. A working insert does not clear a move failure. Follow the [recovery rules](05-recovery.md) for each capability. Never replay a past action.

### Removing the last control

When the user disables the last button or clears the last assigned key, switch off that feature. Preserve the empty configuration and the other feature's settings. A failure that hides a control never changes the user's choices.

When the user tries to switch the empty feature back on, show the button choices or open the shortcut settings. Keep the feature off until the user chooses a button or successfully assigns a key. Canceling leaves it off and empty. Keep the [first-use presets](../../rebuild/spec/03-youtube-music.md#1-features-switches-and-settings) for first use only.

### Acceptance cases

The [status calculation](../../../src/background/monitor/derive.ts#L56-L97) currently overlooks player-bar Save and the picker key. The [existing Music test](../../../src/background/monitor/monitor.bun-test.ts#L153-L172) also treats loss of inserts as loss of both queue actions. Use these cases to check the revised behavior.

1. Enable only player-bar Save. Repeat with only the picker key in its feature. Both start **Working**. With Like enabled and its shared command missing, each feature becomes **Partly working** and keeps saving. Disable Like and verify **Working** again. Lose the shared save command with no other control enabled and expect **Not working**.
2. With both Save buttons enabled, lose only the expected player-bar position. Row Save works. Name player-bar Save and show one notice. Repeat with the bar intentionally hidden and expect no new warning.
3. With the picker key alone, lose pointed-item reads across the tab. Expect **Partly working**. A press on an unreadable row opens nothing and explains why. With nothing pointed at, the same key opens the picker for the verified playing song. Repeat with the two target types reversed.
4. With only player-bar Save and only the picker key in their respective features, lose the picker. With a verified quick-save playlist, Quick actions is **Partly working** without a notice. Quick-action shortcuts is **Not working**. Clear the playlist and verify that neither feature can save.
5. Test each queue action alone as a button and as a shortcut. With moves unavailable, insert a new song once and leave a waiting entry unchanged. With inserts unavailable, move a verified waiting entry without an insert command and leave new songs out. Check both destinations. Expect **Partly working**, no duplicate entries and no notice. Hide the affected button and explain each failed press. Fail both operations and expect **Not working**. Restore one and expect **Partly working**.
6. Remove the last button and then the last assigned key. Check that each feature switches off independently without a failure notice or badge. Try to enable each, cancel and reopen Settings. Both must still be off and empty. Choose one button or assign one valid key. Only that feature and the selected control become active.
