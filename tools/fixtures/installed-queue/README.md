# Check cross-tab queue selection and saving in installed builds

Run this command at the repository root with Node 24 and Bun on the build host.

```sh
timeout -k 10 540 remote-job -- bash -ec '
  bunx --no-install playwright install --with-deps --no-shell chromium firefox
  bun run build
  bun run build:firefox
  node tools/fixtures/installed-queue/check-browser.mjs
'
```

Expect two passes per browser. The short temporary path keeps the Chromium socket within the Linux path limit. The runner installs temporary copies in new headless profiles. It replaces the onboarding and settings pages to send version 2 consent and settings requests. It leaves the manifest, background and content scripts unchanged.

Playwright serves two local watch pages at the YouTube origin and blocks other page requests. Both pages report a playing video in a separate queue for the same synthetic account. The players record playback calls without playing media. A local command handler updates the destination panel and returns an add receipt.

The runner clicks **Add to playing queue** in the first tab and chooses **Second track**. It checks the confirmation, the exact add action, both queue orders and playback. It also checks that saving stays off, the extension sends no checkpoint activity and local storage holds no saved queue.

The synthetic account has no playlist setup. The runner turns on queue saving without reloading either watch page. It waits for both open tabs to send their first position. After another add, it checks the saved order and the middle track's position at 15 seconds. It pauses at 29 seconds and seeks to 63.25 seconds while paused. Each step must update the saved position without changing the order or current track.

In the first tab the runner pauses at 41 seconds and clicks a simulated native thumbnail button. The fixture appends the video after a short delay. Perchling must save the second queue as edited without marking it watched. The player must stay paused and the extension must send no add command.

The runner reloads that first tab with the same queue paused at zero. After the new document reports its position and the panel refreshes, the saved positions must still be 41 and 63.25 seconds. The check covers a document reload. A browser restart still needs a separate test.

The runner checks that the local record is gone when Settings confirms that saving is off. It seeks again, resumes playback and adds another video. The test fails if the record returns, even briefly. It reports any further checkpoint messages separately.
