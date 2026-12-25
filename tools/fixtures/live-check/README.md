# Rehearse the signed-in live check

The live check is the extension a person runs with a test account before a release. [Signed-in evidence](../../../docs/development/releasing.md#signed-in-evidence) explains how. This rehearsal installs the built live check in Chromium and Firefox and runs it against a local YouTube. It needs no account, and a pass says nothing about the live site.

Run this command at the repository root with Node 24 and Bun on the build host.

```sh
timeout -k 10 540 remote-job -- bash -ec '
  bunx --no-install playwright install --with-deps --no-shell chromium firefox
  bun run build:livecheck
  node tools/fixtures/live-check/check-browser.mjs
'
```

The check exits with a nonzero status on failure. It takes three optional arguments: the browsers, a folder for screenshots and one scenario's name. For example, `node tools/fixtures/live-check/check-browser.mjs firefox "" "signed out"` runs one scenario in Firefox. Each browser takes about two minutes, so two jobs with one browser each finish sooner.

## What runs

Playwright answers every request to the two YouTube sites. `site.html` stands in for YouTube's page, with a player, a play queue, a video card and YouTube's own request functions. `check-browser.mjs` stands in for the server. It holds the account and the playlists and records every write that arrives. Each scenario has its own profile and server.

Playwright can't automate extension pages in Firefox. The runner therefore adds two scripts to its copy of the Firefox build. One opens the live-check page. The other asks the runner which button to press. It also replaces the page's request for site access, because Firefox answers that request only for a person's click. The live check itself runs unchanged.

## What a pass covers

- **Signed out.** The run refuses to start and sends no write.
- **Stopped at the question.** The page shows the account's name and handle. No video opens and nothing is written before a press on "This is my test account", and stopping there writes nothing.
- **YouTube.** Every route of every YouTube job passes, along with the full checks for the site. The playing queue job adds a video on a watch page, takes it back and finds the rest of the queue unchanged. The scratch playlists are gone afterwards.
- **Account switch on YouTube Music.** The account changes right after the first playlist exists. The run stops, writes nothing more, reports the cleanup as failed and says what to do. After the account returns, "Finish cleanup" deletes the playlist.

In every scenario, all writes go to private playlists the run created, a playlist that existed before stays unchanged, no delete is sent twice and the page offers no export.

The YouTube Music jobs that need its play queue, like or library state aren't simulated here. `src/livecheck/run.bun-test.ts` covers their order and cleanup with a simulated site.
