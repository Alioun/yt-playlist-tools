# Which Music items can trigger this signal?

Type: research
Status: claimed
Labels: wayfinder:research
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

## Question

Which reproducible cases make Perchling reject a Music item, and what can the redacted report actually identify?

The outline has a top-level `title`, an array with nested `items`, and a nested `rendererContext.commandContext.onTap.innertubeCommand`. The [page reader](../../../src/page/read-gateway.ts) sets `pageType` to `other`. The [outline](../../../src/shared/contracts/shape-outline.ts) merges unknown keys. Neither identifies the original page.

Compare supported rows, cards, queue items, and page headers against the [Music parser](../../../src/page/read-parsers.ts) and recorded examples. Removing both queue commands from the [synthetic header](../../../src/page/gateway.specimens.ts) reproduces the signal. That experiment establishes a possible cause. It leaves the original item and the correct action unknown.

Separate a supported item that Perchling misreads from an unsupported item or an ambiguous target. Identify the smallest privacy-safe example that could justify a parser change. Record any missing evidence.
