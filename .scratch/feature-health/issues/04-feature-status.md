# When should a failure change feature status?

Type: grilling
Status: open
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 02

## Question

What evidence justifies **Partly working** or **Not working** after Perchling has ruled out a failure confined to one item?

Use the [review of failures across features](02-failure-scope.md) to distinguish repeated reads of the same item from failures across different items. Compare one lost action, an unavailable optional capability, a missing shared dependency, and a site that cannot start. Account checks must still prevent writes to the wrong account.

For each case, settle which actions stay usable and which notices, status lines, and badges the user sees. Include a Music header that fails before any interaction and a YouTube card that fails on a key press.
