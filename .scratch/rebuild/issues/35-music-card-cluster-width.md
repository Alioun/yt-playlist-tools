# Keep a wide button set on YouTube Music cards clear of the play button

Type: task
Status: resolved
Labels: ready-for-agent
Part of: [Rebuild (2.0)](../map.md)

## Problem

UI-YM-11 in `spec/05-ui.md` puts the card buttons bottom-left, on the line of YouTube Music's play button at bottom-right. Albums and playlists get two buttons, which take 68 px. A song or video card can also get Save, which is a 54 px split, and Like. Library, Mix, Album and Artist are opt-in and add 32 px each. With Play next, Add to queue, Save, Like and Mix the set takes about 198 px, so on a 226 px card it ends about 206 px from the left. The play button starts about 174 px in.

The card host is stacked above the overlay (`z-index: 2`, appended last in `ytmusic-item-thumbnail-overlay-renderer`). A click on the play button's left part then lands on our last button. Commit 6e53dc0a's design review found this. That commit doesn't cause it.

## To decide

Cap the card set at what fits beside the play button, wrap it to a second line above, or move the extra buttons into a ▾ like the row's. The widths above are estimates from the skin and need a measurement on the live site.

## Answer

The user chose on 2026-12-10: the set wraps upward. The first buttons in the user's order keep the bottom line, level with the play button, and later buttons go to lines above. No line limit, since the set shows only during hover. The card host's `max-width: calc(100% - 68px)` ends each line 8 px before the play button, and `flex-wrap: wrap-reverse` stacks the lines upward. UI-YM-11 records it.
