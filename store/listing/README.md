# Store listings

Use the [existing Firefox Add-ons listing](https://addons.mozilla.org/firefox/addon/youtube-playlist-tools/) and the intended Chrome Web Store item. Keep the Firefox ID `{cc70cd21-2cc6-444b-bd89-496909346091}` and the `youtube-playlist-tools` address through submission. Time the name change with the public Firefox release. Follow the [rename checks](../../.scratch/feature-health/issues/14-rename.md#order-of-changes) before changing any address.

Enter the listing fields by hand. The patch release check freezes this directory. Use the [release checklist](../../RELEASING.md) to verify the candidate, private reviewer access and published links.

## Files

| File | Where it goes |
|---|---|
| [Description](description.md) | Paste into both stores. In Firefox Add-ons, put `Formerly YouTube Playlist Tools.` and a blank line first through 2.x. |
| [Small promo tile](promo-small-440x280.png) and [marquee](marquee-1400x560.png) | Chrome graphic assets. Keep both identical to the [brand files](../../assets/brand/). |
| `screenshot-1-save.png` to `screenshot-5-settings.png` | Screenshots in both stores, in this order. |
| [Firefox icon](../../assets/icon/amo-128.png) | Upload in the Developer Hub. Chrome uses the packaged `brand/store-128.png`. |
| [Chrome dashboard answers](../cws-dashboard.md) | Privacy, test instructions and manual publication settings. |
| [Release notes](../release-notes/2.0.0.md) | Public notes for version 2.0.0. Reserve the [reviewer instructions](../notes/reviewer-full.md) for the private review field. |

## Fields

| Field | Firefox Add-ons | Chrome Web Store |
|---|---|---|
| Name | Perchling for YouTube™ | Perchling for YouTube™ |
| Summary | Save to Watch Later or any playlist with a click or shortcut. Auto-add videos you watch. Choose Play next and Add to queue buttons on YouTube Music. Every feature starts off. Formerly YouTube Playlist Tools. | Save to Watch Later or any playlist in one click or a shortcut, auto-add what you actually watch, and Add to queue on YouTube Music. |
| Category | Photos, Music & Videos | Tools (Productivity) |
| Homepage | https://alioun.github.io/yt-playlist-tools/ | The same |
| Support | https://github.com/Alioun/yt-playlist-tools/issues/new/choose | The same |
| Privacy policy | https://alioun.github.io/yt-playlist-tools/privacy/ | The same on the Privacy tab |
| License | MPL-2.0 | Not asked |
| Compatibility | Firefox desktop only. Firefox for Android stays unticked. | Not asked |

Firefox Add-ons allows 250 characters in the summary. Chrome takes the name and summary from the [manifest messages](../../src/public/_locales/en/messages.json). The manifest description allows 132 characters.

## Screenshots

The [five previews](previews/) use the built Chromium extension with synthetic data. They show the popup and Settings on the development build. **Keep them out of the dashboards.** They do not establish that a signed-in action worked or that the final package passed its checks.

Rebuild the previews from the repository root with [the capture script](../../tools/store/capture.mjs).

```sh
remote-job --fetch store/listing/previews -- bash -ec 'bun install --frozen-lockfile && bun run build && bunx --no-install playwright install chromium && node tools/store/capture.mjs'
```

The script uses a fresh browser profile, blocks web requests and supplies synthetic account, permission, playlist and playback responses. It captures the actual controls at 100% zoom. It adds the caption and Perchling logo outside the captures.

For both stores, capture the same five 1280×800 PNGs from the release candidate in a clean profile with the light theme at 100% zoom. Save them beside the promo images in the order below. Recapture Settings for images 2 and 5. Images 1, 3 and 4 need the site views below in place of the popup and Settings previews.

| # | Shows | Caption |
|---|---|---|
| 1 | A YouTube channel's videos with the thumbnail stack, and the picker open with check marks and keys | Save to any playlist in one click. |
| 2 | Settings › YouTube › Playlist shortcuts, with three labelled shortcuts and the recorder | Your keys, your labels. |
| 3 | A YouTube Music album page with Play next and Add to queue in the header and on rows, and the toast after the header's Add to queue, with Undo | YouTube Music, one click away. |
| 4 | A watch page with the popup open, This video showing a partly added status line, and the auto-add playlists unfolded | Auto-add what you actually watch. |
| 5 | Settings › YouTube, with feature rows, footprint tags and two features on | Everything starts off. |

Keep the preview caption style with Perchling's type, grey background and teal to violet accent. Use the "Perchling Demo" account and neutral playlists such as "Recipes to try", "Finished" and "Music for work". Use only videos the account owns or Creative Commons videos. Exclude personal data and crop or obscure YouTube's logo.

## Credits and attribution

Keep the GatherTube credit to Karim Elgazar and the final trademark paragraph in both descriptions. Use "Shorts" on its own to match that attribution.
