# Tests and CI

[← Development](README.md)

## Tests

Every test runs under `bun test`, and the repo has no other runner. Unit and component tests sit beside their code as `*.bun-test.ts`, and the cross-cutting ones live under `tests/` as `*.test.ts`. [`bunfig.toml`](../../bunfig.toml) preloads Svelte compilation, happy-dom and the fake browser.

```bash
bun run test                    # test:bun, then test:fixtures
bun run test:bun                # every Bun test
bun run test:bun --shard 2/8    # the second of eight slices, as one CI job runs it
bun run test:fixtures           # the gates in tools/fixtures/gates.ts
bun run lint                    # oxlint, with the type-aware promise rules
bun run format                  # oxfmt, rewriting files in place
bun run format:check            # oxfmt, failing on any file it would change
```

Bun ignores `[test] timeout` in `bunfig.toml`, so both runners pass `--timeout` themselves. A test gets 30 s unless the test or its gate sets its own. Bun also hides passing tests when it detects an agent, so both runners set `AGENT=0` for the child. One Bun process uses one core, so the whole suite takes about 20 minutes serially. Keep a test file to about a minute, and split a file that grows past that, as the store's recovery tests are split.

[`.oxlintrc.json`](../../.oxlintrc.json) makes floating promises and awaits of non-promises errors. Its other rules only warn for now.

`bun run compile` and the fixture `tsc` gates check with TypeScript 7 through `@typescript/native`. TypeScript 7's npm package has no compiler API, so `package.json` also installs TypeScript 6 as `typescript6`. svelte-check 4.7 accepts only TypeScript 5 or 6, so run it through [`scripts/svelte-check.mjs`](../../scripts/svelte-check.mjs), which serves its `typescript` imports from `typescript6`. Its `--tsgo` flag still finds TypeScript 7. The seven test files that parse source with the compiler API import `typescript6` directly. They are five `*.bun-test.ts` files in `src/background/store/`, plus `tests/guards/checker.ts` and `tests/guards/forbidden.ts`. Remove the alias and the launcher once svelte-check supports TypeScript 7 and those tests have moved off the compiler API.

[`.oxfmtrc.json`](../../.oxfmtrc.json) holds the house style: no semicolons, double quotes, no trailing commas, lines up to 200 characters. It leaves Svelte files alone, because oxfmt's Svelte support is experimental, and it skips prose, fixture records and the files the G28 approval covers. The one commit that reformatted the repo is listed in [`.git-blame-ignore-revs`](../../.git-blame-ignore-revs). Run `git config blame.ignoreRevsFile .git-blame-ignore-revs` once, and `git blame` skips it.

## Before pushing

Run `bun run check:build`. It checks formatting, builds Chrome, packages Firefox and checks that the store archives exclude the pilot fixture and the signed-in live check. It then checks both manifests, bundle sizes and UTF-8. It stops at the first failure. Run lint, type checks and tests separately.

## Check installed builds

The `svelte-pilot` CI job installs the production builds in disposable Chromium and Firefox profiles. The [queue check](../../tools/fixtures/installed-queue/README.md) verifies that an add reaches the chosen tab once, that opt-in works in open tabs and that disabling saving erases the copies. These checks use local pages. Native Windows and signed-in testing remain separate [launch checks](../../RELEASING.md).

The [accessibility checks](../../tools/fixtures/installed-accessibility/README.md) run axe-core and check reduced motion on extension pages and controls in both browsers.

The [control recovery check](../../tools/fixtures/installed-recovery/README.md) runs Firefox and Chromium against local YouTube and Music pages. It counts picker openings and simulated playlist edits after a failure. The [Firefox upgrade rehearsal](../../tools/fixtures/firefox-upgrade/README.md) checks migration, rollback, repair and development build isolation in disposable profiles. It also updates 1.4.5 with YouTube tabs open, with access removed, while disabled and around browser restarts. Both checks can update the extension to a later build with its controls in use.

The [live-check rehearsal](../../tools/fixtures/live-check/README.md) runs the build that produces the [signed-in evidence](releasing.md#signed-in-evidence) against a local YouTube in both browsers. It covers the account question, an account switch and the cleanup.

The [timing check](../../tools/fixtures/installed-timing/README.md) measures page loads, the picker, idle and playback cost, and the popup's first frame against the budgets. CI doesn't run it, because the limits are set for one idle reference machine. Run it there before a release.

## Check Music controls

```bash
bunx --no-install playwright install chromium firefox
node tools/fixtures/music-quick/check-browser.mjs
```

The same fixture runs in Chromium and Firefox. It clicks the quick actions, the search link, the card's play button and the empty space beside a wrapped action. It also checks that the search row receives a blur event when the focused controls detach.

## Watch YouTube for changes

YouTube can change at any time, so two checks try the live sites without an account.

```bash
bun run watch:static                                    # YouTube's own files and public answers, about 5 s
bunx --no-install playwright install chromium
bun run build
bun run watch:browser                                   # the built extension on both sites, in a window, about a minute
bun run watch:browser --build <folder> --source <src>   # another build, with the source it came from
```

The static watch downloads both sites' pages, scripts and styles as Chrome and as Firefox. It looks for the strings in [`needles.ts`](../../tools/watch/needles.ts), then runs the public reads through the extension's own parsers. The browser watch installs the build in a fresh Chromium profile, presses its buttons and checks that the queues grow. It tries a page with a miss a second time before it calls the miss red.

The browser watch opens a window. On Linux without a display, install `xvfb` and `xauth` and run `xvfb-run -a bun run watch:browser`.

| Result | Exit code | Meaning |
|---|---|---|
| green | 0 | Every check passed |
| red | 1 | At least one check failed. Each miss names the features it breaks |
| inconclusive | 2 | YouTube showed a bot check or a consent page, refused to play a public video, or a page didn't load. The checks that needed it say nothing |

When code starts to depend on something new in YouTube, add a needle for it. A test fails when a needle's string is no longer in `src/`.

[`watch.yml`](../../.github/workflows/watch.yml) runs both every day. When a check fails, it opens one issue labelled `youtube-change` and keeps it current. It closes the issue once both are green. Three scheduled runs in a row without a clear result open the issue too. To test a release candidate, start the workflow by hand with its commit as `ref`. Such a run must be green to pass, and it never touches the issue. GitHub's servers may meet more bot checks than a home connection, so run the commands above on your own computer when a run is inconclusive. GitHub also turns the schedule off after 60 days without activity in the repository.

## Read a diagnostics report

Pipe one English report from **Diagnostics** to `bun run diagnose`, or run `bun run diagnose < report.txt`. The command runs locally and writes the summary to stdout. It leaves out browser details, routes, shape data and free text.

Read each site's reported feature status alongside **Check now** and the session signals. For example, Music can pass every check while `itemInfo` has a session signal. `not checked` means the job was absent from that site's check. The [feature registry](../../src/shared/features/registry.ts) identifies required jobs, optional jobs and jobs that individual actions use. A shared job is a lead. The report cannot establish a cause or tell whether an earlier signal still applies.

## CI

[`ci.yml`](../../.github/workflows/ci.yml) runs on pushes to `dev` and `main` and on every PR. It lints, checks formatting, typechecks, runs the fixture gates and runs `test:bun` as eight parallel jobs. It builds both targets, checks UTF-8, uploads both builds and runs the [release decision](releasing.md) cases in [`release-meta.test.sh`](../../scripts/release-meta.test.sh).

[`check-manifest.ts`](../../scripts/check-manifest.ts) compares every manifest field with the expected value for that build. The 2.0 series excludes the optional notification permission used by the queue follow-up. Only the Firefox beta build carries a custom update URL. The tests under `tests/release/` cover the AMO metadata and the Pages site builds. [Dependabot](../../.github/dependabot.yml) groups packages that must update together.

## Installing a dev build

Every CI run keeps both builds for 30 days, as `chrome-mv3-<sha>` and `firefox-mv3-<sha>`. Pushes to `dev` can also produce a signed Firefox build. The run's summary links them.

```bash
gh run list --branch dev --workflow ci.yml --limit 1   # find the run
gh run download <run-id>                               # unzips both into ./chrome-mv3-<sha>/ and ./firefox-mv3-<sha>/
```

- **Chrome:** open `chrome://extensions`, turn on Developer mode, then **Load unpacked** and pick the `chrome-mv3-<sha>` folder.
- **Firefox, signed** (pushes to `dev`): download `perchling-dev-<version>-firefox-signed.xpi` from the run, then in `about:addons` click the gear and **Install Add-on From File…**. It stays installed across restarts. Its version is `package.json`'s plus the run number, for example `1.5.0.57`, and it never updates itself: install the next one by hand.
- **Firefox, unsigned** (every run, PRs included): open `about:debugging#/runtime/this-firefox`, then **Load Temporary Add-on…**. Pick the zip as downloaded from the run page, or `manifest.json` inside the folder `gh run download` made. It's gone when Firefox restarts.

Use a separate test profile so only one copy handles each page. On pushes to `dev`, both Firefox artifacts use **Perchling Dev for YouTube™** with ID `{5544b530-3003-4c1d-8773-dc02cc7fd803}`. The first install starts with separate settings and asks for consent. Other CI runs produce temporary builds with the public ID. Keep those out of a profile with the listed add-on.

Before enabling signing, restrict the `amo-dev` environment to `dev`. Set `SIGN_ISOLATED_DEV_BUILDS=true` to sign on Mozilla's unlisted channel. The old `SIGN_DEV_BUILDS` switch has no effect. Verify the signed package and update it twice in a disposable profile. Check that the public copy keeps its data and consent. Then update the public copy and check Perchling Dev. Earlier signed builds such as `1.5.0.277` share the public ID and need a separate upgrade test to listed 2.0.0.
