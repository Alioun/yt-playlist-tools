# Rehearse Firefox upgrades and emergency rollback

Run these commands at the repository root. The browser run needs a Linux x86-64 worker with Bun, uv, curl, tar and Firefox's shared libraries. Start with a clean build directory so only one Firefox runtime ZIP matches.

```sh
python3 -B -m unittest discover -s tools/fixtures/firefox-upgrade
timeout -k 10 540 remote-job --linux -- tools/fixtures/firefox-upgrade/run-linux.sh esr140 esr153 developer release
```

Omit the channel arguments to run Firefox Release alone. The script downloads the English browsers and [Mozilla's listed 1.4.5 XPI](https://addons.mozilla.org/firefox/downloads/file/4307180/youtube_playlist_tools-1.4.5.xpi). It checks the XPI's SHA-256 before installation. It builds the Firefox ZIP once with `bun run zip:firefox`. Record the printed ZIP hash, versions and results together.

Each case starts headless Firefox with a new profile. The driver installs the signed predecessor for upgrade cases. It loads the ZIP and both recovery packages as temporary replacements under the production ID. It verifies the active ID and version after each install.

- The configured profile gets synthetic values through 1.4.5's own options page and popup. Only the tokens are written directly, because Google issues them. The pages must save exactly the keys and values that the rehearsal expects. The other profiles write the same keys to storage directly, some with a lower watch percentage so a video reaches its goal sooner. The test checks playlist cleanup, shortcut ownership, settings and credential deletion. It clicks **Not now**, checks that no scripts registered, then agrees to auto-add alone. Both playlist targets must stay unclaimed without an account.
- In the same profile, the rollback runs 1.4.5's files at the next patch number. The test sends both add messages and observes the background page's missing-token errors and fetch attempts. The repair uses the candidate's files one patch higher again. It must restore the same script registrations and preserve all local records.
- A second profile simulates an interruption after the migration wrote its three records. The test restores the old keys alongside those records before cleanup and schema creation. Startup must finish without regenerating the records.
- An untouched update and a fresh install must both wait for consent. Only the fresh install should open onboarding.

Keep these results separate from [public update verification and the other launch checks](../../../.scratch/feature-health/issues/16-launch-checks.md#verify-public-firefox). Temporary replacement does not test Mozilla's update service, signed candidate delivery or a real browser crash. This run opens no YouTube page. The next two do.

## Update with YouTube tabs open

```sh
timeout -k 10 540 remote-job --linux -- tools/fixtures/firefox-upgrade/run-linux.sh --open-tabs esr140 esr153 developer release
```

A local proxy answers for `www.youtube.com` with the [live-check page](../live-check/README.md) and two made-up playlists. It refuses every other host, so nothing reaches YouTube or Google. The 1.4.5 profile starts with auto-add, a Shift+S shortcut and one playlist for each.

- In the first profile, the update and **Agree** come before any YouTube tab. The first watch page must take over the 1.x playlists and use them.
- In the second profile, a watch page with a playing video and the home page are open when the update arrives. Shift+S must reach 1.4.5 in both tabs before the update. Until **Agree**, the pages must see no element, event or request of Perchling's and no handled key.
- After **Agree**, the same documents must show one watch button. Alt+Shift+P must open one picker. Shift+S and auto-add must each save once and show one message. Shift+S must also save the home page card under the pointer.
- A later build then replaces the candidate while a message is on screen. The same checks must pass in both open tabs and in a new one. Consent and settings must not change. A video that was half watched and closed before the update must need only the other half afterwards. Before that, closing a tab must save its progress also while the background is stopped and when the tab is its window's last.

The later build is the candidate with a higher patch number and its own build name in the scripts. Both updates are temporary replacements. The [recovery check](../installed-recovery/README.md#update-with-both-sites-open) repeats the second update in Chromium and Firefox with YouTube Music open too.

## Restart, disable or remove access around the update

```sh
timeout -k 10 540 remote-job --linux -- tools/fixtures/firefox-upgrade/run-linux.sh --restarts esr140 esr153 developer
```

Here Firefox finds and installs the update itself. Its background update check reads a local update manifest through the proxy and downloads the candidate. Firefox holds back an update that needs the user's approval, so an installed update proves that no prompt was due.

- **Access removed.** YouTube access is gone before the update. The update must not bring it back. The note must offer **Give access to YouTube**. After Firefox's own prompt and **Agree**, the controls must work.
- **Disabled.** The add-on is off during the update and a browser restart. Once enabled, it must migrate the 1.x data, open the note and wait for consent.
- **Note seen.** The browser restarts once before **Agree** and once after. The note must stay closed and the data unchanged. **Review** must open the note again. Consent, settings, scripts and controls must survive the second restart.
- **Note closed unseen.** The note must open once more at the first restart and never at the second. The badge and **Review** must stay.

This differs from a real update in four ways:

- The update manifest and file come from the local proxy, not from Mozilla.
- The candidate is unsigned, so the profile turns signature checks off. Release Firefox ignores that setting, so this check needs an ESR or Developer Edition.
- The driver calls the functions behind the add-ons manager to remove access and to disable or enable the add-on. It clicks nothing there.
- The driver presses **Allow** through the prompt's own button, not with the mouse.

Two scenarios run at a time. Treat a failure on a busy machine as a bug until its cause is known. A slow start once opened the upgrade note twice.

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
