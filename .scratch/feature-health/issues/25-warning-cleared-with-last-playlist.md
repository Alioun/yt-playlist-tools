# Removing an account's only playlist also clears its warnings

Type: task
Status: needs-triage
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

Found by the installed acceptance check and the reviews before 2.0. It can wait until after that release, because no playlist or setting is lost.

## What happens

A feature shows a warning. The user clears the only playlist chosen for that account, and the warning disappears although the fault remains. The next failed use brings it back.

## Cause

Clearing the last choice removes the account's setup. `src/background/store/owner-setup.ts` publishes that as an account removal, which drops the account's recorded failures.

## Work

Decide whether an empty setup should drop recorded failures. If not, keep them until the account is removed on purpose.
