# What proves that controls recover on Firefox for Windows?

Type: grilling
Status: resolved
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 12

## Question

Use the [control recovery plan](12-restore-controls.md) to choose which cases to reproduce.

What evidence must a candidate provide when Windows lock and unlock does not reproduce the fault every time?

Start with eligible controls on YouTube and YouTube Music in a signed-in Firefox profile. Record a working baseline. Lock and unlock Windows repeatedly with the tab foregrounded and in the background. Include sleep and resume separately. Check the original tab before touching it, then after focus, navigation, refresh and opening a new tab. Record a full restart as a comparison only.

Define the time allowed for controls and keyboard handling to return without a manual refresh or restart. Verify one response per fresh input with safe test doubles for writes. Confirm that recovery itself changes no queue, playlist or playback state. Test disabled features, revoked access, account changes and private windows.

Pair the native Windows run with repeatable tests that force each failure, including one that survives a reload. Include a Chromium regression check. Specify which redacted observations to keep, how to report an inconclusive run and what blocks publication.

## Answer

Before Firefox 2.0 ships, require both native Windows runs and repeatable tests of the [known failures](12-restore-controls.md#what-to-repair) in Firefox and Chromium. If both sets pass without reproducing the original incident, record "Original cause unconfirmed." The [existing browser fixture](../../../tools/fixtures/music-quick/check-browser.mjs#L23-L31) loads a script into a test page. It cannot prove recovery of an installed extension after Windows unlocks.

### Native Windows runs

The user relaxed the signed-in requirement for this schedule on 2026-12-25. The 56 cycles run in a real Windows desktop inside a virtual machine, on synthetic pages for both sites, without a Google account. Windows itself must lock, unlock, sleep and resume, and its event log must show each event. Pausing the machine isn't sleep. On 2026-12-28 the user accepted these cycles, together with the [signed-in live checks](../../rebuild/issues/25-live-checks.md) in both browsers on macOS, without a signed-in run on a physical Windows PC.

Install the candidate builds from the same commit in separate browser profiles. On each site, verify site access, a working button and an assigned shortcut on an eligible item. Use actions that open the playlist picker without selecting a playlist. Check that each input opens it once, then dismiss it. Keep a working baseline for the same tab and settings.

Run this schedule on YouTube and YouTube Music in each browser. Keep the four browser and site combinations separate.

| Windows event | Tab in front | Tab in the background |
|---|---:|---:|
| Lock and unlock without sleep | 5 | 5 |
| Sleep and resume | 2 | 2 |

That gives 14 cycles per site per browser and 56 observations per candidate. Count a sleep cycle only under sleep, even if Windows also locks.

1. Observe the original tab before any input or check that could wake Perchling. For a background tab, record what can be seen passively, then bring it to the front. Leave hidden or discarded tabs alone until the browser restores them.
2. Start the clock when the document is visible, can run scripts and has the native site controls needed for the test. Use evidence independent of Perchling. Waiting for its first reply would hide a slow or missing startup.
3. Require both the button and shortcut to be usable within **five seconds**. Allow up to two seconds for the entire first attempt, one second before the single recheck and up to two seconds for that recheck. Registration, file loading and all probes share their attempt's deadline. Later focus events cannot restart the clock.
4. Record when the button and key handlers are ready without sending a command. Then click once, dismiss the picker and press the shortcut once. Verify one response per input on the intended item. A visible but inactive control fails. A later successful press alone cannot prove timely recovery.
5. Preserve the original result before checking focus, in-site navigation, a refresh and a fresh tab separately. Use a full browser restart only for comparison. If recovery needs the popup, **Retry**, a refresh or a restart, the ordinary cycle fails.

The five seconds measure elapsed time until the controls work. This release requirement applies to Firefox too. The [Chromium performance budgets](../../rebuild/spec/07-quality.md#L279-L282) measure a separate cost.

### Repeatable tests

On both sites in both browsers, run the [recovery acceptance cases](12-restore-controls.md#acceptance-cases). Force each failure separately. Include missing registrations that survive refresh, stalled replies, stale handlers, replaced controls and a background restart. Check the one-second delay, cancellation on success, no third attempt and zero recovery wakes on healthy returns.

Deliberately withhold the extension code in a separate case. Confirm that opening the popup repairs verified gaps in the current tab and its site's registrations. Apply the same five-second limit starting at popup opening when the site is ready. Test continued silence and an unresponsive background against the [popup rules](12-restore-controls.md#what-the-user-sees).

Replace writes with test doubles that count calls. Expect zero writes during recovery and one call for each fresh authorized write afterward. Check for duplicate handlers and late replies. Repeat with disabled features, revoked access, an account change and private windows. Verify that restrictions still hold and private signals stay out of storage and reports.

### Evidence and publication

In every test, verify that recovery never replays a press, triggers Gather or Auto-add, changes a queue or playlist, closes a tab or interrupts playback.

Keep a local record for the candidate commit and builds. Separate native and forced results. For each cycle record browser and Windows versions, site, event, tab position, cycle number, readiness and elapsed times, input counts and outcome. Follow the [startup evidence rules](10-startup-evidence.md#evidence-to-capture-on-windows) for the first failed or unknown step and changes of document or background. Exclude private activity, identifiers, page content, URLs and raw errors.

- **Pass** requires every scheduled cycle and forced case to pass in both browsers. No average or later success can excuse a miss.
- **Fail** blocks the candidate on the first confirmed miss or unsafe effect, apart from the [accepted miss in 2.0.0](#accepted-miss-in-200). Keep the result, fix the cause and repeat the full checks in both browsers on the replacement build.
- **Inconclusive** means evidence is missing, for example when site readiness or the input count is unclear. Keep that result and repeat only the affected cycle or case on the same build. Hold publication until every required result is clear. A known failure takes precedence.

### Accepted miss in 2.0.0

On 2026-12-30 the user accepted one failed cycle, `chromium.www.sleep.foreground.1`, for the 2.0.0 candidate `ba7cde4f7` only. After sleep, the picker opened 4,352 ms after the page became visible from the button and 5,192 ms after it from the shortcut. The limit is 5,000 ms. The test presses the shortcut only after it has used the button, and the shortcut's own answer took 30 ms. Each input opened the picker once, and nothing unsafe happened.

- **Suspected cause.** The button and the shortcut were ready at once. Most of the delay, about 3 seconds, lay between choosing **Save** in YouTube's menu and the picker. The virtual machine had one processor, and every load reading in the 19 minutes before the cycle was 95% or higher. Chrome stops the extension's service worker when nobody uses it and starts it again for the next message, so a slow start on the busy machine is the likely reason. The run didn't time that start on its own. The fixture was meant to wait for an idle Windows and went on without one.
- **Repeats.** The same cycle passed all 19 times it completed, on 10 fresh virtual machines. The slowest button took 2,268 ms and the slowest shortcut 3,080 ms. In 11 of those cycles nobody had used the page for six minutes before the sleep. Of the 16 machines started, seven stopped before they had finished their two cycles, six because Windows stayed busy and one because a load reading timed out. Those missing cycles are inconclusive.
- **What stays.** The result stays **fail** in the local record, and `check-recovery.ts` keeps reporting it. It must be the only failure that the command lists. A second miss, an unsafe effect or a new candidate ends this exception.
