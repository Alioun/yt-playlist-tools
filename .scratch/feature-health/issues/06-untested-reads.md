# Which skipped reads should Check now name?

Type: grilling
Status: open
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 02

## Question

How should Settings and the copied report explain a passing check when the read behind a warning never ran?

Use the [review of failures across features](02-failure-scope.md) to decide which skipped reads to name and how to count them. Distinguish a missing item, account, or serving tab. Cover a check in a different tab from the failure and an old signal that has since cleared.

Use the reported case as a test. Three Music reads succeed while `itemInfo` remains untested. The result must say what ran and leave unrelated failure evidence intact. Keep [the report](../../../src/ui/settings/diagnostics.ts) free of item names, account details, and page URLs.

The [diagnostics command](../../../scripts/diagnose.ts) already infers `not checked` for a job with a signal but no check result. It accepts only `ok` and `failed` in the check list. Include both the current and proposed report formats in the [compatibility tests](../../../tests/scripts/diagnose.test.ts).
