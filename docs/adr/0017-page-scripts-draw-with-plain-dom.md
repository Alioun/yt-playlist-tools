# Page scripts are unlisted scripts in one ordered registration per site, drawn with plain DOM

Page code is built as WXT unlisted scripts and registered by the background at runtime. Each site gets two registrations: one page-world entry (the gateway), and one isolated-world entry listing the site core, the UI kit, and each feature that's on, in that order. The kit and the features draw with plain DOM calls. Svelte reaches a page only with the lazy popovers.

We chose the registrations for three reasons:
- Only files within one registration have a guaranteed order, and features need the kit loaded first.
- WXT's content-script wrapper costs 3 KB per file.
- That wrapper also posts a message the page can see.

We chose plain DOM because every open YouTube tab holds what these scripts load. The [running-cost check](../../.scratch/rebuild/spec/07-quality.md#768-running-cost) normally allows 5 MB per tab. Version 2.0.0 has two temporary exceptions, Q-PERF-68 for Chrome and Q-PERF-69 for Firefox. Svelte was half of the kit's file while the toast was its only component.

There are no manifest content scripts and no web-accessible resources.

## Considered options

- **One Svelte runtime in the kit, linked by the features:** we built this and dropped it. It cost each tab about 37 KB of script, 0.5 MB of memory in Firefox and 0.2 MB in Chromium. It also needed a build step that collected the Svelte names each feature used.
- **WXT content scripts with `registration: "runtime"`:** they keep the 3 KB wrapper.
- **One registration per piece:** no guaranteed order between them.
- **The kit owning every component:** a switched-off feature's UI would still load.

## Consequences

- One build hook links the features to the kit's library and the kit to the core's. The build fails when Svelte appears in a page file other than `popovers.js`.
- In-page UI updates its elements by hand, so a redraw must keep a focused control in place.
- The lazy popovers (picker, watch-page menu) carry their own Svelte and Bits UI.
- Both browsers clear registrations on every extension update. The background restores them at start-up and re-injects open tabs.
