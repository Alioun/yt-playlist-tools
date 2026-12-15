# When should Gather share a failure across tabs?

Type: grilling
Status: open
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 04

## Question

When should a failure in one tab stop Gather from using a destination in another tab on the same account?

Apply the [shared status rules](04-feature-status.md) to a shared player failure and to failed queue or playlist jobs. Include two tabs that disagree, a failed Undo followed by a new gather, and an automatic retry. Keep accounts and private windows separate.

Decide which tab supplies the evidence for each destination and how Perchling can observe recovery without repeating a write.
