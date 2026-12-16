# Where can Perchling lose controls after Firefox wakes?

Type: research
Status: claimed
Labels: wayfinder:research
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

## Question

The user reports that controls sometimes disappear, especially after locking and unlocking Windows. A page refresh fails to restore them. Quitting Firefox completely and starting it again restores them.

Which failures can survive a refresh, and which affect only one document? Trace both sites through [script registration](../../../src/background/registrar/registrar.ts), [the tab probe](../../../src/background/adapters/registrar-probe.ts), page and background connections, account and settings delivery, feature startup, and replacement of page elements.

Compare a resumed tab, a reload, a new tab, a background restart and a browser restart. Include failed or partial registration, skipped tabs, stale build markers, timed-out messages and a missing control despite a healthy connection. Identify what retries today, what can block another tab, and which failures the user can distinguish from intentional limits.

Cite tests or short offline reproductions. Separate verified behavior from possible causes. Identify the smallest safe observations needed on Windows. Do not collect account details, item data or URLs.
