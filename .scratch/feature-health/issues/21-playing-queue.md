# How should a video reach the YouTube queue already playing?

Type: grilling
Status: open
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 20

## Question

The user wants to [add to queue](../../../GLOSSARY.md#queue) from a YouTube video card or watch page in any tab or window. On other websites, the user wants the browser menu on a recognizable YouTube link. The selected video goes last without interrupting playback or taking focus.

Use the [queue evidence](20-youtube-queue-evidence.md) to decide which destinations qualify. How should Perchling choose when several tabs are playing, the player is paused, or the current video has no queue yet? When should it ask the user to choose? Cover signed-out use, different accounts and private windows. Distinguish this action from the local thumbnail button, [Gather](09-gather-tabs.md) and YouTube Music.

Which links qualify without reading the surrounding website? What happens if a card changes, the destination closes or its queue changes before the command arrives?

Define what confirms one addition, where the user sees the result and when Undo is safe. Test an existing copy of the video, two rapid presses and a lost reply. How can Perchling avoid adding twice or removing an earlier copy?
