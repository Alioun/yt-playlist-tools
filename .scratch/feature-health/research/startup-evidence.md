# Where Perchling can lose controls after Firefox wakes

A full reload creates another chance to start the page. It still uses the browser's registered scripts, the running background, and session storage. **Check the two registrations for the affected site first, then check whether the new document received settings.** Both failures can affect a fresh tab. A detached button in the old document cannot. The same layout or timing problem can recur in the new document.

This is an offline investigation of [revision 8846761](https://github.com/Alioun/yt-playlist-tools/tree/8846761c92a5d5fb1d90cb845e018fec0ce46387). The reported recovery after quitting Firefox is consistent with several paths below. No evidence identifies a Windows unlock event, a frozen tab, or a particular Firefox fault as the cause. The [earlier Music report](../map.md#what-the-report-establishes) establishes a failed item read in that case only.

## What changes on each attempt

| Attempt | What can persist, and what gets another chance |
| --- | --- |
| Resume the same document | The core, file markers, failed feature starts, and detached elements can remain. Visibility changes [deliver notices](../../../src/site/core/core.ts#L214-L223) and [recheck Music's player bar](../../../src/site/features/music-actions/feature.ts#L343-L360). They [send no second hello](../../../src/site/core/extlink.bun-test.ts#L11-L34). A discarded tab that loads a new document belongs in the next row. |
| Reload the page | A matching [registered script](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Content_scripts#persistence) can run again. The new document has its own [core and markers](../../../src/site/core/adapters/start-core.ts#L9-L25). The same tab can still have a session record and prior health evidence. An in-site navigation alone [changes the watch target](../../../src/site/features/watch-button/feature.ts#L220-L228). |
| Open a new tab on the same site | The new tab has a different [tab record](../../../src/background/tabs/tabs.ts#L147-L174). It shares the site's registration, background, settings, and potentially a [cached view for that site and account](../../../src/background/tab-view/last-view.ts#L32-L36). Success here points toward the old tab or a timing difference. |
| Restart the background alone | Firefox can [recreate an idle event page](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background). [Boot](../../../src/background/boot.ts#L23-L34) creates new message handlers and a [new registrar](../../../src/background/boot.ts#L92). Its queue starts empty and it revisits eligible tabs. Existing documents and [normal session records](../../../src/background/tabs/tabs.bun-test.ts#L10-L41) can survive. Current file markers still suppress injection. |
| Quit Firefox completely and reopen | [Session storage clears](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/session), including [normal tab records](../../../src/background/adapters/starting-owner.ts#L51-L63) and cached views. The background and documents start again. [Registrations persist by design](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/scripting/RegisteredContentScript). [Profile startup](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/runtime/onStartup) triggers another pass. Restart alone does not grant access or enable a setting. |

## How a page gets controls

### Registration affects future documents

Firefox needs site access. The [manifest](../../../build/manifest.ts#L26-L30) requests YouTube access and makes Music optional. The [owner](../../../src/background/compose/registrar.ts#L19-L46) supplies settings and readiness. A held owner prevents a pass. Missing consent or an unsupported layout leaves the desired list empty. While consent is held, [only UI routes run](../../../src/background/boot.ts#L118-L157). [Agree can activate services](../../../tests/background/consent.test.ts#L111-L133) without a browser restart.

The [planner](../../../src/shared/features/registration.ts#L77-L100) selects enabled features with matching site conditions. Music also needs `musicSection`. Each selected site gets a top-frame pair. The page script runs in MAIN at document start. The isolated script runs at idle and lists the core, any required kit, and feature files in order. The [registry](../../../src/shared/features/registry.ts#L93-L170) includes page-specific exceptions such as Gather. A site with no selected page has no pair.

The [registrar](../../../src/background/registrar/registrar.ts#L227-L242) removes obsolete entries, then updates and adds scripts for YouTube before Music. It [reads back mutations](../../../src/background/registrar/registrar.ts#L146-L179). A rejection, incomplete result, or unreadable result ends the pass before open-tab repair. A first-site failure can prevent work on both sites. An earlier successful write can remain. A failed readback leaves the actual state unknown. Reloading alone does not request a pass in a running background. Missing MAIN can leave the core without an account answer. Missing isolated code leaves no core or controls.

[Partial effects are fault injections](../../../src/background/registrar/registrar.bun-test.ts#L161-L211). [MDN specifies](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/scripting/registerContentScripts) that a failed registration call registers no scripts. Separate calls can still leave different results across sites. The [next requested pass](../../../src/background/registrar/registrar.ts#L269-L294) reads actual state again. Creation, a changed owner snapshot, permission changes, and profile startup [request passes](../../../src/background/registrar/registrar.ts#L314-L343). There is no failure timer or tab-activation subscription. A message answer [refreshes the owner](../../../src/background/boot.ts#L168-L178), but an unchanged snapshot sends no notification.

### Repairing open tabs is separate

[An eager pass](../../../src/background/registrar/registrar.ts#L240-L268) visits existing matching tabs when a desired feature file is new relative to the last completed pass. Startup clears that comparison. Correcting a missing browser registration alone need not revisit a tab. [Priority](../../../src/background/registrar/registrar.ts#L57-L65) goes to the active tab in the focused window, then audible tabs, then recent tabs. Discarded tabs and tabs [explicitly reported frozen](../../../src/background/adapters/registrar.ts#L53-L69) are excluded. Locking Windows alone proves neither condition.

The [top-frame probe](../../../src/background/adapters/registrar-probe.ts#L19-L55) reads the isolated file map and separately asks MAIN whether its page and jobs listeners recognize the build. It uses a native document identifier when present and otherwise an isolated marker. [Injection](../../../src/background/registrar/registrar.ts#L195-L225) rechecks the document, permission, and markers around each file. The [native target](../../../src/background/adapters/registrar.ts#L115-L123) is frame zero. Navigation can intervene between checks.

- A vanished or ineligible tab, or a direct probe reporting closed, inaccessible, or unsupported, lets the pass continue. The adapter maps thrown probe errors to inaccessible. A successful pass records the desired files even for skipped tabs.
- A missing observation, changed document during the chain, or unconfirmed execution can abort the rest of the pass. A failed post-execution observation counts as an injection failure. At this stage the registrations for future documents have already been checked.
- [Reconciliation and on-demand injection share one queue](../../../src/background/registrar/registrar.ts#L134-L145). A pending native call has no registrar deadline and can hold later tabs and requests on either site. A settled rejection releases the queue. [The same wait applies to a pending execution](../../../src/background/registrar/registrar.bun-test.ts#L398-L416). This wait does not by itself block Firefox's registered scripts or the independent hello receiver.
- [On-demand injection](../../../src/background/registrar/registrar.ts#L295-L312) covers the page, core, kit, jobs, or popovers. It cannot request a feature file. [Tab routing](../../../src/background/tabs/tabs.ts#L198-L228) can try core injection once after a transport or invalid-answer failure, then ping again within its budget. A timeout skips that fallback. A later [page job](../../../src/page/start.ts#L48-L85) can request its file again through [the same queue](../../../src/background/compose/actions.ts#L372-L379).

An [older build](../../../src/background/registrar/registrar.bun-test.ts#L418-L438) does not satisfy the probe. A stale marker for the current build can. [Core disposal](../../../src/site/core/core.ts#L213-L228) leaves the map in place. [Feature files mark themselves before startup](../../../src/site/feature.ts#L11-L19). Even a new registrar can skip a dead core or failed feature in an existing document.

### A ping can succeed without settings

1. The [YouTube](../../../src/entrypoints/page-www.ts#L7) and [Music](../../../src/entrypoints/page-music.ts#L7) page scripts defer reading site configuration until the first request. Without an account snapshot, [MAIN leaves hello unanswered](../../../src/page/channel.ts#L86-L91). Signed out is a valid snapshot. [PageLink](../../../src/site/core/page-link.ts#L127-L154) allows two seconds for a valid answer and account projection. It [sends once](../../../src/site/core/page-link.ts#L307-L315). A timeout or later account change [disarms the link and clears the view](../../../src/site/core/extlink.ts#L96-L108). A lost runtime identity [disposes it on use](../../../src/site/core/extlink.ts#L64-L88).
2. Once PageLink is ready, [ExtLink](../../../src/site/core/extlink.ts#L110-L155) can answer `bg.ping` with site, build, and account scope even without settings. It asks for `tab.lastView` and `tab.hello` concurrently. The [cache receiver](../../../src/background/adapters/tabs.ts#L237-L257) bypasses the [startup gate](../../../src/background/adapters/runtime-gate.ts#L32-L62) and excludes private tabs. The [deadlines](../../../src/shared/contracts/tabs.ts#L38-L61) are two seconds for recall and five minutes for hello. If store readiness never settles, the gate can hold messages across documents.
3. The [hello handler](../../../src/background/adapters/tabs.ts#L197-L221) checks the sender and current tab. [Tabs.seen](../../../src/background/tabs/tabs.ts#L295-L323) first takes a [bounded session snapshot](../../../src/background/tabs/tabs.ts#L119-L143). A separate [two-second budget](../../../src/background/tabs/tabs.ts#L22) covers lookup, recording the tab, producing the view, and rechecking the tab. [View production](../../../src/background/tab-view/producer.ts#L55-L124) requires consistent settings, account, setup, statuses, notices, and session state. A slow or rejected projection can leave a known tab and return `null` well before five minutes.
4. [A live view replaces a recalled view](../../../src/site/core/extlink.bun-test.ts#L121-L204). An explicit null withdraws it. A timeout preserves an already recalled view, or leaves the page empty on a cache miss. Late replies get ignored. A valid push takes precedence. [Publication](../../../src/background/tab-view/publication.ts#L75-L130) reacts to changes for known tabs and [checks eligibility and pings again](../../../src/background/tabs/tabs.ts#L469-L520). It has no periodic retry. A push can help a ready link. It cannot revive a disarmed link.
5. [FeatureHost](../../../src/site/core/feature-host.ts#L94-L146) needs both a definition and a matching view that enables the feature. An exception stops that feature's scope. The [core ignores the error](../../../src/site/core/core.ts#L188-L195). For example, [Music actions require the kit](../../../src/entrypoints/feature-music-actions.ts#L8-L13). [Repeated enabled views do not retry](../../../src/site/core/feature-host.bun-test.ts#L195-L219). Removing the feature from the view and enabling it again, or starting a fresh document, can retry it.

### A running feature can lose its control

| Control | Expected absence | What can go wrong after placement |
| --- | --- | --- |
| [YouTube watch button](../../../src/site/features/watch-button/feature.ts#L197-L228) | Outside Watch or enabled Shorts, in fullscreen, when marked unavailable, or [without enough room](../../../src/site/features/watch-button/feature.ts#L97-L151). | The observer restores a removed child inside the same row. Replacing the whole row after the [last placement attempt at 2.5 seconds](../../../src/site/features/watch-button/feature.ts#L26-L31) can leave it detached until navigation, a [view change, or fullscreen change](../../../src/site/features/watch-button/feature.ts#L258-L267). |
| [YouTube queue button](../../../src/site/features/queue-button/feature.ts#L100-L169) | Requires a supported pointed item or end card. | It rechecks the item and link and conceals stale targets. [Pointer, focus, and fullscreen events](../../../src/site/features/queue-button/feature.ts#L260-L271) can refresh the target. |
| [Music rows and cards](../../../src/site/features/music-actions/feature.ts#L199-L253) | Hover or focus, [item support, enabled actions, account requirements, and existing native controls](../../../src/site/features/music-actions/offer.ts#L12-L27) determine the offer. Blur can hide it. | A failed item read draws nothing. An unchanged element and signature can suppress another placement after the host disappears. Moving away and back or receiving a view can trigger another offer. |
| [Music headers](../../../src/site/features/music-actions/feature.ts#L255-L277) | Only eligible queue actions appear. | A connected header remains in the map if its inner action container disappears. Even the [settling checks](../../../src/site/features/music-actions/feature.ts#L45) skip it. [Navigation or a view change](../../../src/site/features/music-actions/feature.ts#L328-L360) drops the map. |
| [Music player Save](../../../src/site/features/music-actions/feature.ts#L279-L327) | Needs the option, sign-in, a visible document, an available Save action, a visible anchor, and a song. | Visibility and watched attribute changes recheck the bar. A replacement anchor can escape the old observer after settling. The missing-anchor check covers a limited classic-player case. |

## What Windows evidence would distinguish

Current status can miss a failed startup. The [popup and Settings](../../../src/background/compose/page-status.ts#L101-L135) use known tabs. An unknown active tab can appear as other, with health aggregated from other tabs. The [monitor](../../../src/background/compose/monitor.ts#L48-L66) assumes core and account keys are present and starts with no applicable anchor checks. [Check now](../../../src/background/compose/diagnostics.ts#L7-L19) runs selected reads in the [most recent known normal tab per site](../../../src/background/compose/diagnostics.ts#L90-L115). It can miss the affected document, item reads, and detached controls.

Prior [tab health evidence](../../../src/background/monitor/derive.ts#L74-L96) can affect the first view after reload. Only after a successful hello does [the background request clearance](../../../src/background/compose/services.ts#L315-L329) of [previous signals and counters](../../../src/background/store/monitor-session.ts#L171-L191). This is separate from verifying that a button appeared.

For a future Windows reproduction, compare the affected normal tab before and after unlock, after a true reload, in a fresh same-site tab, and after a complete restart. Record the first missing stage **before** running checks that can wake the background. Treat an unavailable observation as unknown. Use these proposed [on-device, opt-in](../../../docs/adr/0005-breakage-caught-on-device-fixed-by-releases.md#L3) fields only.

- Record site, feature, Firefox and extension versions, attempt type, and whether the document and background changed. Compare identities locally and discard the identifiers.
- Record whether the feature is expected here, the access and readiness result, desired versus observed registration pair, last operation outcome, and tab eligibility or skip reason.
- Record build match for each required file, page hello outcome, ping outcome, cached or fresh view, null versus timeout, and the first stage that exceeded its deadline. Record only whether validation passed.
- Record feature defined, enabled, started or failed, anchor present, host connected, and visible or intentionally hidden with a fixed reason. If a link is silent, let the background report that independently of the page.

Keep only a short local sequence. Exclude private activity, account details and hashes, item data, URLs, identifiers, page text, payloads, and raw errors. Never replay a save, queue edit, or other user action to test recovery.

## Offline verification

The following focused runs passed 359 tests across 19 files with Bun 1.4.3. The repository build check passed on Boat with Bun 1.4.5. These tests use simulated browser ports, clocks, and documents.

```sh
bun test --no-env-file --isolate --conditions=browser --timeout 30000 \
  ./tests/background/{wake,entrypoint,consent}.test.ts \
  ./src/background/{registrar/registrar,adapters/registrar-probe,compose/registrar,tab-view/last-view,tab-view/publication,tab-view/producer,tabs/deadline,tabs/tabs,monitor/monitor}.bun-test.ts \
  ./src/page/start.bun-test.ts ./src/site/core/{extlink,page-link,feature-host}.bun-test.ts \
  ./src/site/features/{music-actions/music-actions,watch-button/watch-button,queue-button/queue-button}.bun-test.ts
```

These additional in-memory experiments used the same fixtures.

- In the [scripted registrar](../../../tools/fixtures/registrar/scripted.ts#L67-L89), enable Auto-add and Music actions with Music enabled. Put focused YouTube first and Music second. A frozen first tab or inaccessible initial probe let Music start. Thawing the tab and reconciling unchanged settings skipped it again. Simulated startup filled it. An unobserved first probe or execution without a marker stopped Music despite four correct registrations. A new explicit pass recovered both. [Holding a probe](../../../tools/fixtures/registrar/scripted.ts#L214-L225) also held a queued Music core request until release.
- In the [watch fixture](../../../src/site/features/watch-button/watch-button.bun-test.ts#L33-L72), mount the row and advance three seconds. Remove the entire row, create a replacement, dispatch visibility change, and advance five seconds. The button stayed absent until a fullscreen change.
- In the [Music header fixture](../../../src/site/features/music-actions/music-actions.bun-test.ts#L335-L351), replace the action box with an empty shallow clone after the first successful placement. Visibility change and five seconds of clock time left it empty. Publishing the same enabled view restored the buttons.

This [tab fixture](../../../tools/fixtures/tabs/harness.ts#L96-L179) reproduces the shorter deadline inside hello. The results were `unavailable`, one known tab, then `seen` on a fresh hello.

```sh
bun --conditions=browser - <<'TS'
import {tabsFixture,nativeTab,signedIn,fixtureView,deferred} from "./tools/fixtures/tabs/harness"
const h=tabsFixture()
h.seedTab(nativeTab(1),signedIn())
const start=deferred(), finish=deferred()
const hello={...signedIn(),hidden:false,fresh:true}
const response=h.engine.seen(1,hello,{...fixtureView,produce:async context=>{start.resolve();await finish.promise;return fixtureView.produce(context)}})
await start.promise
h.clock.advance(2000)
console.log("result", (await response).kind, "known", (await h.engine.known({kind:"all"})).length)
finish.resolve()
console.log("new hello",(await h.engine.seen(1,hello,fixtureView)).kind)
await h.dispose()
TS
```
