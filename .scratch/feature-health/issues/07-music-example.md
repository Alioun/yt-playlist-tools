# Reproduce a failure on a supported Music item

Type: task
Status: open
Labels: wayfinder:task
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 01

## Question

Can the agent reproduce a rejected Music item whose native menu offers a command for one identifiable target?

Start with the [existing Music examples](01-music-evidence.md). If a live example is needed, record only the kind of page, the trigger, and the kind of item. A header can fail on navigation alone. Check hover, focus, and shortcut targeting separately. Leave the queue and playlists unchanged.

Reduce the example locally to the fields needed for a replay. Replace titles and identifiers, preserve matching and conflicting values, and omit URLs, account data, and tokens. Pair the failing example with one that must still fail because its target is ambiguous.

Record which command YouTube Music offers and where the reader fails. If the failure remains unreproducible, leave this ticket open. The shared status decisions remain independent.
