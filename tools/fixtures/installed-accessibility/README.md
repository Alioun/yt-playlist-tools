# Check accessibility in the installed extension

Run this command at the repository root with Node 24 and Bun on the build host.

```sh
timeout -k 10 540 remote-job -- bash -ec '
  bunx --no-install playwright install --with-deps --no-shell chromium firefox
  node node_modules/wxt/bin/wxt.mjs build
  node node_modules/wxt/bin/wxt.mjs build -b firefox
  node tools/fixtures/installed-accessibility/check-browser.mjs
  node tools/fixtures/installed-recovery/check-browser.mjs --accessibility
'
```

The runner installs each build in a disposable profile. Firefox needs `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1` for WebDriver BiDi to evaluate scripts in extension tabs. The runner sets it only for the Firefox process it launches.

Before consent, axe-core checks each full document after a switch appears and fonts load. The runner prints the browser, page, rule, selector, and failure summary for each violation. Any violation or test error makes the command exit with a nonzero status.

With reduced motion enabled, the runner picks a first-run feature, follows a settings link to the Auto-add card and opens the popup consent sheet. A popup opened as a tab cannot submit consent. The runner writes a synthetic consent record to the disposable profile and delays the account request to keep the loading indicator visible. It checks active animations for properties other than opacity during each interaction.

The second command uses the [recovery fixture](../installed-recovery/README.md) to load local YouTube and Music pages. It checks the installed extension's inline controls, YouTube thumbnail overlay, Music card on hover, open picker, signed-out toast and settings notice. To trigger the notice, the fixture clicks a simulated leftover control while the settings reply is delayed. It samples animations on each frame with reduced motion enabled.

These checks use extension tabs and synthetic accounts. The release tester still checks the browser toolbar, live sites and screen reader behavior.
