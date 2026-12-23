# Rehearse Firefox upgrades and emergency rollback

Run these commands at the repository root. The browser run needs a Linux x86-64 worker with Bun, uv, curl, tar and Firefox's shared libraries. Start with a clean build directory so only one Firefox runtime ZIP matches.

```sh
python3 -B -m unittest discover -s tools/fixtures/firefox-upgrade
timeout -k 10 540 remote-job --linux -- tools/fixtures/firefox-upgrade/run-linux.sh esr140 esr153 developer release
```

Omit the channel arguments to run Firefox Release alone. The script downloads the English browsers and [Mozilla's listed 1.4.5 XPI](https://addons.mozilla.org/firefox/downloads/file/4307180/youtube_playlist_tools-1.4.5.xpi). It checks the XPI's SHA-256 before installation. It builds the Firefox ZIP once with `bun run zip:firefox`. Record the printed ZIP hash, versions and results together.

Each case starts headless Firefox with a new profile. The driver installs the signed predecessor for upgrade cases. It loads the ZIP and both recovery packages as temporary replacements under the production ID. It verifies the active ID and version after each install.

- The configured profile starts with synthetic values in 1.4.5's local storage. The test checks playlist cleanup, shortcut ownership, settings and credential deletion. It clicks **Not now**, checks that no scripts registered, then agrees to auto-add alone. Both playlist targets must stay unclaimed without an account.
- In the same profile, the rollback runs 1.4.5's files at the next patch number. The test sends both add messages and observes the background page's missing-token errors and fetch attempts. The repair uses the candidate's files one patch higher again. It must restore the same script registrations and preserve all local records.
- A second profile simulates an interruption after the migration wrote its three records. The test restores the old keys alongside those records before cleanup and schema creation. Startup must finish without regenerating the records.
- An untouched update and a fresh install must both wait for consent. Only the fresh install should open onboarding.

Keep these results separate from [public update verification and the other launch checks](../../../.scratch/feature-health/issues/16-launch-checks.md#verify-public-firefox). Temporary replacement does not test Mozilla's update service, signed candidate delivery or a real browser crash. This run uses no YouTube session. It cannot verify signed-in ownership, access prompts, disabled add-ons or behavior in open YouTube tabs.
