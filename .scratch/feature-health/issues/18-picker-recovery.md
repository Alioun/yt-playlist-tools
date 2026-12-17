# How should the picker recover when the song saves but the choice fails?

Type: grilling
Status: open
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 08, 17

## Question

Use the [picker evidence](17-picker-evidence.md) and [Music control rules](08-music-controls.md).

How should the user know which playlist contains the song, which playlist Perchling will use next time, and whether either result is still uncertain?

Start with the reproduced case on both sites. Pin a playlist, then choose the same row. What confirms that the intended destination is already set? Distinguish a quick-save destination, a shortcut assignment and a one-off save.

Decide what the checkbox, pin, success line and error mean together. Specify when Refresh helps, what Try again retries and what Undo can safely reverse. Cover an existing item, a newly saved item, a lost reply at each step, a rejected settings write and a choice changed in another tab. Never add a second copy, remove a pre-existing entry or silently replace a newer choice.

Include reopening the picker, a subsequent one-click save, a changed account and a private window. Apply the result to each affected site and distinguish local feedback from a shared feature warning.
