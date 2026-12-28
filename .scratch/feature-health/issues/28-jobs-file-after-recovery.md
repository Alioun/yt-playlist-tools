# The first action after a recovered storage read can fail

Type: task
Status: needs-triage
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

Found in the review of the storage fix for 2.0. It is rare, and pressing again works, so it can wait until after that release.

## What happens

The registrar holds back a tab's page scripts while it can't read the stored settings. An action in that tab, such as a save from the popup, asks for the page scripts and the file that runs jobs with `registrar.ensure(tabId, { jobs: true })`. When this request is also the one that finds storage readable again, the action fails.

## Cause

The recovery starts a full reconciliation, which replaces the running request. The reconciliation adds the page scripts and leaves out the jobs file that only the replaced request had asked for. See `src/background/registrar/registrar.ts` and its caller in `src/background/compose/actions.ts`.

## Work

1. Reproduce it in a registrar test: the first read fails, and the second one succeeds inside `ensure` with `jobs: true`.
2. Carry the request for the jobs file into the reconciliation that replaces it, or run the request again afterwards.
