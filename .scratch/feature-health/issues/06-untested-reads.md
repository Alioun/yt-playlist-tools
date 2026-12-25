# Which skipped reads should Check now name?

Type: grilling
Status: resolved
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 02

## Question

How should Settings and the copied report explain a passing check when the read behind a warning never ran?

Use the [review of failures across features](02-failure-scope.md) to decide which skipped reads to name and how to count them. Distinguish a missing item, account, or serving tab. Cover a check in a different tab from the failure and an old signal that has since cleared.

Use the reported case as a test. Three Music reads succeed while `itemInfo` remains untested. The result must say what ran and leave unrelated failure evidence intact. Keep [the report](../../../src/ui/settings/diagnostics.ts) free of item names, account details, and page URLs.

The [diagnostics command](../../../scripts/diagnose.ts) already infers `not checked` for a job with a signal but no check result. It accepts only `ok` and `failed` in the check list. Include both the current and proposed report formats in the [compatibility tests](../../../tests/scripts/diagnose.test.ts).

## Answer

In Settings and the copied report, name each skipped routine read and each untested read tied to a current warning or an unresolved breakage signal. Explain why each was skipped. An isolated item failure qualifies even when the [feature stays working](04-feature-status.md).

Count only attempted reads. The total includes successes and failures. List skipped reads separately. Count or list each read once per site, even when several features depend on it. Keep **Check now** read-only.

### Results by tab and over time

Use the [most recently used eligible tab](../../../src/background/compose/diagnostics.ts) on each site. If a read passes in another tab, count the success and say that the affected tab remains untested. Leave its warning intact. Describe the difference without tab identifiers, account details, item names, or URLs.

After [recovery](05-recovery.md), mark the earlier signal as `cleared` in the copied report's history. A cleared signal contributes no warning or skipped read. A later check of an unrelated job cannot clear the signal.

### Acceptance cases

| Situation | Expected result |
|---|---|
| Music account, cast state, and playing song pass. An unresolved `itemInfo` signal concerns two features. | Show "3 of 3 checks passed" and "Item details weren't checked because they need a specific item." Name `itemInfo` once in the report's skipped reads. |
| Two Music reads pass and one fails. Item details still need a target. | Show "2 of 3 checks passed". Name the failed read and explain the skipped item read separately. |
| The YouTube tab is signed out and the account read succeeds. | Count one success in one attempt. Explain that the account label and playlists require a signed-in account. |
| A site has no eligible tab. | Name the skipped routine reads and explain that they need an open tab on that site. If neither site can run, keep the prompt to open YouTube. Never report "0 of 0 checks passed" or use a private tab. |
| A read succeeds in a different tab from the failure. | Both Settings and the report say "Passed in another tab. The affected tab wasn't checked." No extra attempt counts toward the total. |
| The affected Music tab later confirms recovery for `itemInfo`. | Keep the cleared signal only in report history. Omit item details from skipped reads unless a current problem still concerns them. |

### Report compatibility

Test the diagnostics command with both formats. Keep reading older reports with `ok`, `failed`, or `not run`, including older feature status names. Preserve the existing inference for a signal with no check result. Leave the reason, tab, and recovery state unknown when the report lacks them.

For new reports, verify that the command distinguishes an explicit skip and its reason, a pass in another tab, and a cleared signal. Keep rejecting malformed input without echoing private text.
