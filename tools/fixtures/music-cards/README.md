# Music card clicks

This check answers the launch gate "Music card clicks" on stock Firefox for Windows. It opens the live YouTube Music site signed out, with the built extension in a fresh profile, and clicks Perchling's buttons on covers with a real pointer.

A click passes when the queue holds the intended item once, in its place, and the page never tried to leave or reload. The `beforeunload` event is the sign of an attempt to leave. A token in the page shows whether it reloaded.

Two cases need nothing from YouTube. One uses a shortcut beside a stand-in for the YouTube Music Premium offer, which is an open dialog in the page's markup. The other has the page itself ask before it leaves, because YouTube Music asks only while music plays and GitHub's machines get no playback.

Run it with geckodriver on the path: `node check.mjs <firefox build> <page.js>`. The workflow builds both files from the candidate. Results name cases only, never titles, addresses or accounts.
