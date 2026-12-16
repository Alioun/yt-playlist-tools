# How should Perchling restore missing controls without a browser restart?

Type: grilling
Status: open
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
