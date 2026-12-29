# Music card clicks

This check answers the launch gate "Music card clicks" on stock Firefox for Windows. It opens the live YouTube Music site signed out, with the built extension in a fresh profile, and clicks Perchling's buttons on covers with a real pointer.

A click passes when the queue holds the intended item once, in its place, and the page never tried to leave or reload. The `beforeunload` event is the sign of an attempt to leave. A token in the page shows whether it reloaded.

Run it with geckodriver on the path: `node check.mjs <firefox build> <page.js>`. The workflow builds both files from the candidate. Results name cases only, never titles, addresses or accounts.
