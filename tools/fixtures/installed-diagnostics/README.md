# Copy diagnostics reports from installed builds

Run this command at the repository root with Node 24 and Bun on the build host.

```sh
remote-job --fetch .output/diagnostics-reports -- bash -ec '
  bunx --no-install playwright install --with-deps --no-shell chromium firefox
  bun run build
  bun run build:firefox
  node tools/fixtures/installed-diagnostics/check-browser.mjs
'
```

The check runs Chromium and Firefox on YouTube and YouTube Music. Add a run such as `firefox-music` to do one of the four alone. Add a stage after it, `policy`, `reports` or `picker`, to do one part of that run. On a slow host, do the runs one after another.

The check exits with a nonzero status on failure. It saves each copied report and what `bun run diagnose` says about it in `.output/diagnostics-reports`.

## What runs

The runner installs copies of both builds in disposable profiles and serves the [recovery fixture's page](../installed-recovery/README.md) at the two site addresses. `items.js` adds two items Perchling cannot read, one it can, and switches that make single answers fail. All accounts, playlists and videos are synthetic. The browsers reach no outside address.

The copies differ from the packages in one way. Their manifest grants the declared Music access, because headless browsers cannot accept its prompt.

## What a pass covers

- **Policy.** The privacy link on the first page opens the policy address. The runner answers that address itself, so check the published page separately.
- **Reports.** Check now and Copy run in the extension's settings page. The copied text must equal the shown report and hold no address, account, title, playlist or video. Reports cover an item that could not be read, the next item that could, a failed read, a read that passed only in another tab, a repaired read and a signed-out page. `bun run diagnose` must tell a skipped read from a passed one.
- **Picker.** A shortcut without a playlist offers Choose. The runner pins a playlist alone, pins and then picks, and picks a playlist that already holds the video. It counts simulated saves and presses the same shortcut again. It also loses the reply to a save, reopens the picker, and removes the check marks from the playlist answer. On YouTube Music, a lost reply must leave each feature at Working.

## What this leaves open

The picker part does not cover lost or rejected settings writes, account changes, private windows or withdrawn consent. Unit tests in `src/site/popovers/recovery.bun-test.ts` and `src/shared/picker/model.bun-test.ts` cover their logic.
