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

## Check an already migrated development profile

Use the signed 1.5.0.307 XPI from [GitHub Actions artifact 17604119525](https://api.github.com/repos/Alioun/yt-playlist-tools/actions/artifacts/17604119525). Its SHA-256 must be `f8f652091c159289dbad973eb09552783ca23bd121e4adefc712981d3138c4e1`. The archive itself contains the extension, with `manifest.json` at its root. Keep the original outside Git.

Set `SIGNED_DEV_XPI` to the local path of that file. The temporary copy below travels to the worker with the checkout.

```sh
(
  set -eu
  artifact=$(mktemp tools/fixtures/firefox-upgrade/signed.XXXXXXXX)
  trap 'rm -f "$artifact"' EXIT
  cp "$SIGNED_DEV_XPI" "$artifact"
  timeout -k 10 540 remote-job --linux -- tools/fixtures/firefox-upgrade/run-linux.sh \
    --development "$artifact" esr140 esr153 developer release
)
```

This separate run installs signed 1.4.5 and then signed 1.5.0.307 under the public ID. In one profile, the driver agrees to auto-add on the public copy and pauses Perchling Dev. In the other, it pauses the public copy and agrees without features on Perchling Dev. It opens no YouTube pages.

The driver uses the [CI manifest script](../../../scripts/firefox-dev.ts) to install Perchling Dev and update it twice under its own ID. It then replaces the public copy. After each update it compares both copies' local records, consent and registered scripts against their own prior state.

The three Perchling Dev packages use temporary run numbers 308 through 310. The public replacement uses the built ZIP, with a temporary version of 1.5.1 when the checkout still builds 1.5.0. These replacements test local isolation. Signed distribution under the new development ID and the listed public upgrade still require separate verification.
