# Where can one failure disable unrelated work?

Type: research
Status: claimed
Labels: wayfinder:research
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

## Question

Across all features on both sites, which failures can stop work beyond the item, action, or tab that failed?

Trace the [feature dependencies](../../../src/shared/features/registry.ts), [active signals](../../../src/background/store/monitor-session.ts), [status calculation](../../../src/background/monitor/derive.ts), and the code that acts on status. Include settings that change which actions are available. Distinguish failures of one item from missing page controls, shared services, and account checks.

For each case, identify what remains usable, which evidence clears the failure, and whether status prevents Perchling from observing that evidence. Check what happens when another tab works or a late failure arrives after a success. Cite existing tests and gaps.
