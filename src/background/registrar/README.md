# Registrar engine

`createRegistrar(ports)` owns script registration and on-demand injection. A routine worker wake reads no registrations and scans no tabs for recovery. Browser startup, extension updates, site access changes, and feature changes schedule reconciliation. The popup calls `recover(tabId, site, until)` for the selected tab even if the registry has no entry.

The sole desired-set planner is `src/shared/features/registration.ts`. The engine preserves its IDs, ordered files, match unions, worlds, run times, top-frame restriction, and session persistence. It removes only the four owned IDs. It never writes feature settings.

## Authority and serialization

`OwnerPort.ready()` must resolve `"ok"` before the engine acts. `OwnerPort.current()` supplies a detached snapshot of readiness, supported schema, effective consent, and current Settings. Its revision must increase whenever those facts change. Its subscription must notify relevant changes promptly, including revocation. The composition owner must derive these facts from the authoritative Store and consent lifecycle. A read-only placeholder is not a binding.

The registrar serializes registration changes per site and file loads per tab. A timed-out native write keeps its place until it settles. A retry must inspect the result before attempting another write. Reconcile requests coalesce while retaining their invalidation revision. A change arriving during an awaited call stops the old pass before another effect and drains a fresh pass. Registration for a site has 30 seconds, because nothing repeats a missed one before the next browser start, a changed switch or the popup. Repairs that the user waits for have two seconds. Mutation failures do not schedule retries. A later explicit request or authority event can start another pass, and each failed invocation remains a failure even if its effect appears in readback.

Every registration change needs a fresh browser observation. Every injection needs current authority, current tab eligibility, and per-document current-build inventory. A resolved API call alone cannot establish success. An in-flight native call cannot be cancelled by disposal or revocation. Disposal removes all owned subscriptions and prevents later port calls. Already invoked calls may finish.

## Injection

A newly selected file-backed feature triggers a scan of open matching tabs. Browser startup scans file-backed selections again. The engine injects only files the probe has not observed at the current build. Order is page, core, kit when required, and feature files in planner order. Each file completes and is observed before another begins. The scan advances after each tab completes or its two-second deadline expires. Priority is the focused window's active tab, audible tabs, and descending `lastAccessed`, with tab ID as the tie breaker.

The engine skips discarded, frozen, closed, inaccessible, and unsupported tabs. It has no wake, activate, reload, or navigation port. The tab list is local to a pass. No second tab registry survives the call. Gather's file-free page entry changes registrations and never triggers injection into already open tabs.

`ensure(tabId, { core: true })` requests page and core. `{ core: true, kit: true }` also requests kit. `{ popovers: true }` requests only popovers and requires the current page, core, and kit already observed. A combined `{ core: true, kit: true, popovers: true }` can request the whole dependency chain. `{ jobs: true }` requests the site's jobs file into the page's world (G42, R200) and requires the current page and core already observed. The probe reports the jobs file only once the page half of this build has taken it. Files named `page-…` are injected with `world: "MAIN"`, every other file into the isolated world. The public request keeps the specification's optional boolean fields. A kit request includes its page and core dependencies. A popovers request requires each prerequisite not included in that request to be observed already. An all-false request performs no injection. These requests never enable a feature. The future bundles own the promise that a one-off core and kit remain inert.

`ProbePort.inspect` must report a stable top-frame document identity and the actual build identity of every loaded file. An unavailable receiver proves no absence. `no-receiver` and `not-observed` refuse confirmation. Known closed, inaccessible, and unsupported tabs can be skipped during reconciliation. The native probe checks the isolated inventory and page response separately. It requests a fresh connection check after file verification. A marker from an old core blocks replacement unless the core has disposed its handlers.

## Failures

`RegistrarError.fact` distinguishes unexpected failures, refusals, failed ports, failed or unconfirmed registration calls, failed or unconfirmed injections, and unavailable probes. Registration failures carry a fresh observed list or an unavailable observation. Injection failures carry the requested file, call outcome, and observed inventory or an explicit unavailable result. Partial rejected calls never become optimistic successes.

The required `backgroundError` callback receives failures from automatic reconciliations. Explicit public calls reject. Background failure reporting cannot start a mutation retry.

## Native targeting

The browser adapter targets a native document ID when the browser supplies one. Otherwise it targets the top frame and compares the isolated document ID on each probe. A navigation can race a frame-targeted browser call. A changed document stops the remaining loads.

The popup waits up to two seconds for registration, file loading, and connection checks together. It rechecks once after one second. A failed manual retry can offer a reload. Only an explicit user choice can reload the selected tab.

Local diagnostics keep the last eight normal-window popup outcomes in worker memory. Each record contains the site and a fixed result. The copied report excludes these records.
