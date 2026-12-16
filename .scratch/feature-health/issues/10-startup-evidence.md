# Where can Perchling lose controls after Firefox wakes?

Type: research
Status: resolved
Labels: wayfinder:research
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

## Question

The user reports that controls sometimes disappear, especially after locking and unlocking Windows. A page refresh fails to restore them. Quitting Firefox completely and starting it again restores them.

Which failures can survive a refresh, and which affect only one document? Trace both sites through [script registration](../../../src/background/registrar/registrar.ts), [the tab probe](../../../src/background/adapters/registrar-probe.ts), page and background connections, account and settings delivery, feature startup, and replacement of page elements.

Compare a resumed tab, a reload, a new tab, a background restart and a browser restart. Include failed or partial registration, skipped tabs, stale build markers, timed-out messages and a missing control despite a healthy connection. Identify what retries today, what can block another tab, and which failures the user can distinguish from intentional limits.

Cite tests or short offline reproductions. Separate verified behavior from possible causes. Identify the smallest safe observations needed on Windows. Do not collect account details, item data or URLs.

## Answer

The [startup investigation and offline reproductions](https://github.com/Alioun/yt-playlist-tools/blob/4ad99a2c29b5b20a522090833082448ee6815346/.scratch/feature-health/research/startup-evidence.md) distinguish failures by what survives a refresh. The Windows trigger remains unknown.

### Failures that can affect a fresh document

Reloading a tab does not ask a running background to repair missing [script registrations](../../../src/background/registrar/registrar.ts#L227-L268). A failed registration pass on YouTube can stop the Music pass. If [background startup](../../../src/background/adapters/runtime-gate.ts#L32-L62) stalls, new tabs can also wait for settings. Restarting Firefox gives both paths another attempt.

A pending browser call can block the [shared injection queue](../../../src/background/registrar/registrar.ts#L134-L145) on both sites. It leaves registered scripts free to run on new documents. Check registration and open-tab repair separately.

### Failures within one document

The offline tests reproduced a [known tab without settings](../../../src/background/tabs/tabs.ts#L295-L323) after two seconds. A fresh request succeeded. A ping can succeed before settings arrive. A [page connection timeout](../../../src/site/core/page-link.ts#L127-L154) and a [failed feature start](../../../src/site/core/feature-host.bun-test.ts#L195-L219) require different recovery paths. Repeating the same settings cannot restart a failed feature.

Replacing the YouTube watch button row or a Music header's action container left controls detached in offline tests. A fresh document removes stale markers and creates new controls, but the same fault can recur.

### Evidence to capture on Windows

Before any check that could wake the background, record the first missing step locally. Compare eligibility, registration, loaded files, page connection, settings delivery, feature startup and control attachment before and after each attempt. Distinguish intentional absence from an unknown result. Keep only fixed outcomes and whether the document or background changed. Exclude private activity, identifiers, page content and raw errors.
