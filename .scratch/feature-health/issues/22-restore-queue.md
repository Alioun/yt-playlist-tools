# How should YouTube restore a queue when the browser reopens?

Type: grilling
Status: open
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 20

## Question

After the user closes and reopens the browser, restore the YouTube queue automatically in order. Return to the same occurrence of the video at the saved playback position. Reuse the browser's restored tab when possible and wait for the user to press Play.

Use the [queue evidence](20-youtube-queue-evidence.md) to decide how Perchling should handle a late or missing restored tab, several saved queues or a newer queue already playing. Distinguish closing the browser from clearing or finishing a queue. What should happen after a crash, an incomplete save or an unavailable video?

What must the user agree to before Perchling saves viewing activity? Specify the minimum local data, when to update or delete it, and how to handle signed-out use, changed accounts, private windows and Clear all data.

Define tests in both browsers for duplicate videos, a reordered queue and a late tab restore. Verify the selected entry and time, one restored queue, no autoplay and no replay of earlier adds. Keep browser restart separate from [restoring missing controls](12-restore-controls.md).
