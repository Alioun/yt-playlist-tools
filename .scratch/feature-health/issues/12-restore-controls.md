# How should Perchling restore missing controls without a browser restart?

Type: grilling
Status: resolved
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 05, 10

## Question

Apply [the recovery rules](05-recovery.md) to the [startup findings](10-startup-evidence.md).

When an eligible tab becomes usable again, how can Perchling identify the first failed step and restore only what broke?

- Cover tab activation, visibility and focus changes, restored or discarded tabs, back and forward navigation, a fresh document, a background restart and an extension update. Include a tab that never received any Perchling code.
- Decide when to repair registrations, load missing files, reconnect the page or background, request current settings, restart a failed feature, or reattach a control. A file marker alone cannot prove that a shortcut works. A silent probe cannot prove a file is absent.
- Set limits on repeated attempts. Combine overlapping signals and isolate failures by tab and feature. Keep [automatic work](../../../docs/adr/0012-automatic-work-is-event-driven-scoped-and-paced.md) bounded. A reconnect must never trigger Gather, Auto-add or a past user action.
- Recheck consent, site access, enabled features, account, private context, document and build before acting. Stop stale work. Preserve intentional restrictions and working controls. Require one live handler per action even after repeated recovery.

Define what the popup and local diagnostics can explain if the tab never answers. Include a safe next step for the user and a test for each failure and recovery path.

## Answer

Restore missing controls quietly when the user returns to an eligible YouTube or YouTube Music tab. Preserve playback, unsaved work and working controls. Never reload, navigate, activate a tab or restart the browser automatically. The Windows trigger remains unknown.

### When to check

Detect a return to the tab through the page's own visibility, focus and `pageshow` events. Combine events for the same return into one attempt. Recheck on page changes, including back and forward navigation. For a restored document, verify what survived. For a new document, discard pending work for the old one and check startup afresh.

On return, first check the page's own connection state, settings, feature starts and expected controls. A healthy return sends no recovery message and causes no background wake. Repair local gaps in the page when possible. Only contact the background if a detected gap needs it, with at most one wake per attempt across all affected features.

A tab with no Perchling code cannot announce its return. If the [script registration is missing](10-startup-evidence.md#failures-that-can-affect-a-fresh-document), even a refresh can leave the tab without code. Check registrations and look for missed tabs at browser startup, after an extension update and when site access changes. Between those events, the user may need to open the popup.

Today the [popup can show other tabs' health](../../../src/background/compose/page-status.ts#L111-L135) when the active tab is missing from the registry. Opening the popup must check the current eligible tab and its site's registrations, even without a registry entry. Repair confirmed gaps quietly and immediately. Leave other open tabs alone.

Today a [new background instance](../../../src/background/registrar/registrar.ts#L324-L342) can [list registrations and scan open tabs](../../../src/background/registrar/registrar.ts#L227-L250) even on a routine wake. Skip that work on routine wakes. Keep normal registration changes when the user changes features. Compare each site's desired scripts with the last set the browser confirmed for that site. A failed or incomplete check leaves that site unverified until the next permitted check succeeds.

Follow the [automatic work limits](../../../docs/adr/0012-automatic-work-is-event-driven-scoped-and-paced.md) and [running cost budget](../../rebuild/spec/07-quality.md#768-running-cost). Defer hidden controls until visible. Preserve necessary background work such as counting playback.

Allow one recheck of the unresolved step one second after the first attempt ends. Cancel the recheck on success or loss of eligibility. Overlapping events share this limit. Then wait for a later return, a relevant change or **Retry**.

Allow [two seconds for each probe](../../rebuild/spec/06-architecture.md#L372). A timeout leaves the outcome unknown. Verify it before repeating an operation. Never start a second copy while the first could still take effect. Use the [Windows recovery checks](13-windows-verification.md) to validate the delay and set a deadline for the whole attempt, including registration and file loading.

### What to repair

Before each repair and before accepting its result, verify the site, document, build, consent, supported settings version, site access, feature switches, account and private context as applicable. Stop stale work. Respect the [account change guard](../../rebuild/spec/04-features-accounts-data.md#L351-L355) until reload. Keep independent actions available.

| First problem observed | Repair and proof |
|---|---|
| Missing or outdated [script registrations](../../rebuild/spec/06-architecture.md#633-runtime-script-registration) | Correct only the differences for that site and read them back. Verify the current document separately. Registration protects future loads. |
| Required code absent | Verify the current document and load only confirmed missing files in dependency order. Keep optional files on demand. A silent probe leaves the result unknown. |
| File marked present but connection lost | Reconnect to the page or background and verify a current reply. A file marker alone proves neither a live connection nor a working shortcut. |
| Background restarted or settings missing | Request current settings even if the tab answers a ping. Accept only the latest matching view. A timeout leaves the result unknown. An explicit withdrawal removes the affected controls. |
| An enabled feature failed to start | Dispose its failed instance and restart just that feature. Verify one live handler for each assigned action without firing it. |
| The site replaced a control or its container | Find the current eligible target and reattach only the missing control. Check attachment and visibility when due. Respect hover, fullscreen, space, sign-in and other intentional limits. |
| Extension updated | Replace old code in place only after verifying that old controls and handlers have stopped. If that cannot be verified, offer **Reload** and let the user choose when. |

During reconnection, keep previously working controls visible only while permission, account and context checks still hold. Cached settings alone cannot authorize an action. Pause actions that need fresh settings, explain blocked presses and require fresh input after recovery. Keep private tabs isolated from the normal settings cache.

### No side effects

Treat reconnection separately from [a new page load](../../../src/background/compose/services.ts#L315-L329). Neither repair nor its messages may trigger Gather, reset an account guard or clear unrelated warnings. Preserve Auto-add's progress and prior attempts for the same playback. [Restoring progress](../../../src/site/features/auto-add/feature.ts#L176-L192) or receiving settings alone must never cause an add. Require a genuine new qualifying event. Never replay a click, key press or write.

### What the user sees

If the tab stays silent, show "Perchling couldn't verify this tab" in the popup. Name the last confirmed step when known. A different tab's success says nothing about this one.

If the background answers and the problem persists after the automatic attempt and delayed recheck, offer **Retry**. Check the current tab and its site's registrations again and repair only confirmed gaps.

If the background still answers but the tab stays silent after **Retry**, keep the tab's status unverified and offer **Reload**. Warn that reloading may interrupt playback or lose unsaved work. Leave the page intact unless the user chooses to reload it.

If the background itself fails to answer, the popup must explain this on its own. Ask the user to reopen the popup. If the service still does not answer, show instructions for reporting the problem without sending anything automatically. Leave the tab alone. Reloading it cannot reliably restore the service.

Keep [Check now](06-untested-reads.md) read-only. Apply the [status and notice rules](04-feature-status.md#status-and-notices) only to confirmed losses. Clear each warning quietly on [newer matching proof](05-recovery.md).

For local diagnostics, follow the [startup evidence and privacy rules](10-startup-evidence.md#evidence-to-capture-on-windows) to record the first failed or unverified step and the outcome of each attempt.

### Acceptance cases

- Switch back to a healthy tab ten times on each site. Expect zero recovery messages, wakes or registration checks. Start a fresh background instance for a routine event with unchanged scripts. Count registration reads, tab scans for recovery and file probes. Expect zero of each.
- Fail the registration check for one site at startup. Verify the other site still completes its check. Keep settings unchanged through a routine wake. Open the popup on the affected site and verify it checks and repairs the missing registration.
- Force a missing settings reply on return. Check the two-second probe deadline, the one-second delay and at most one recovery wake per attempt. Record the measured limits in the running cost budget before release.
- Force each failure in the table separately on both sites. Verify the first failed step, the smallest repair and one response per fresh input. Include a missing registration that survives refresh, a stale file marker and a successful ping without settings.
- Combine repeated focus and visibility events. Hold one site's probe open through both attempts. Verify that other tabs still work, no third attempt starts and a later **Retry** can recover safely.
- Open the popup over an eligible tab missing from the registry. Confirm a missing file and registration. Verify both recover quietly without a click, only the missing file loads and a fresh press works once. Keep another tab healthy and unchanged.
- Repeat with a silent tab. Verify the popup reports uncertainty, injects nothing based on silence and offers **Retry** only after the delayed recheck. Confirm a gap during **Retry** and verify repair. Repeat with continued silence and a responsive background. Check the **Reload** warning, dismiss it and verify playback continues. Verify an explicit reload affects only the intended tab.
- Stall the background before opening the popup. Verify the popup asks the user to reopen it, then gives reporting instructions if the service still fails to answer. Expect no reload offer, automatic report or page change. Restore the connection and reopen the popup. Verify it checks the current tab.
- Delay settings after a background restart. Keep eligible controls visible, explain a blocked press and verify that settings arrival never repeats it. With Gather and Auto-add enabled, restore progress already at its goal. Expect no add or tab closure.
- Navigate, revoke access, disable a feature or change accounts while a reply is pending. Deliver that reply late. Verify no stale control returns. Repeat after an update with and without proof that old handlers stopped.
- Restore a discarded tab, revisit a cached page and replace a button row during playback. Verify no forced reload, duplicate handler, playback interruption, automatic gather or playlist change. Check that [private tab signals](../../rebuild/spec/07-quality.md#L530) stay in memory and never reach storage or a diagnostic report.
