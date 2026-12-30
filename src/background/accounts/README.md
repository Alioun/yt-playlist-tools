# Account labels and seen accounts

`createAccounts` implements normal-window label checks through the canonical Store owner and actual Tabs `accountLabel` job. `onSeen` accepts an internal authenticated `TabContext`. Its account, tab, window, site and privacy come from native routing. A parsed message body is not authentication. Production assembly must obtain this context from Tabs and the authenticated receiver. This unit does not install that binding.

## Normal visits

The owner admits a readable live Setup before any bookkeeping or network read. Seeing a new account creates no Setup, cache, label or `lastAccount` value. `onSeen` returns `no-setup` without fetching, unless the claim then makes the Setup. In that case it looks the name up and leaves `lastAccount` alone, because a newer visit may have ended first. Signed-out and private visits return before owner reads, jobs or writes.

For a normal live Setup, `seeAccountLabel` runs in the existing owner lane. It changes the local `lastAccount` key only when the account changes. A due check reserves `AccountCache.labelAt` in that same local write. Complete record comparison precedes mutation, and complete readback confirms it. Rejected unchanged writes return `failed`. Applied rejection, misleading readback or unavailable confirmation returns `unconfirmed` and stops the owner. A cache or `lastAccount` write allocates no Setup generation and emits no Setup event.

`labelAt` is this browser's attempted check time. It is persisted before dispatch, so a failed or uncertain job consumes its interval across owner restart. No guessed label is stored on failure. A lost process between reservation and dispatch also consumes that interval. This favors the at-most-once requirement over an automatic retry. A current stored label is display data, not proof of a successful recent lookup or account identity.

Exactly 86,400,000 milliseconds after the stamp is due. Earlier times are current. A future stamp, including a backwards wall-clock jump, suppresses checking until the clock reaches that stamp plus 24 hours. The stamp never moves backwards. A missing stamp is due. Invalid clocks are refused before persistence. Both the service clock and owner clock are injected. Production must bind them to the same wall clock.

Due visits coalesce while a lookup is pending for the same existing cache owner and account lifetime. Different accounts remain independent. The actual Tabs `runIn` call pins both the account invocation and routing need to the authenticated context. It supplies no fallback tab, polling, switching or broad refresh. Tabs rechecks native privacy, site and account before dispatch. Failed and uncertain answers remain distinct from a committed update.

## Label completion

Only the real owner's opaque cache capture can complete a reserved lookup. The capture uses existing owner reset and per-account removal revisions. Removal and recreation revoke it. A later check stamp or changed label also refuses an older answer. An unrelated destination, filter or cache edit can survive because completion compares the label field and merges into fresh Setup records in the owner lane.

Changed labels use `executeSetupEdit`. That executor owns document admission, materialization, normalization, first-edit provenance, quota and version refusal, fresh records, and complete readback. Newer Settings alone does not block a readable Setup under ARC-MOD-33. A newer addressed Setup or unreadable authority refuses mutation. Only confirmed Setup changes emit `setup-changed` and schedule the existing sync machinery. A successful unchanged answer confirms its local stamp and allocates no generation or sync write.

Names keep at most 100 Unicode code points. The existing localized `copy_account` message supplies the display fallback. The fallback is never persisted as a fetched identity. Optional handles and HTTPS avatars are checked at admission. Known optional fields absent from the latest answer disappear. Compatible label extensions survive and do not alone cause a redundant label generation.

Completion never writes `lastAccount`. A delayed response cannot replace a newer seen-account choice. The service returns the owner outcome, including stale, refused and unconfirmed results, instead of a boolean success. Disposal stops new service work and completion after an in-flight Tabs answer. An owner operation already submitted before service disposal may finish. Owner disposal retains the owner's own write guards.

## Caller-owned header facts

`readLiveLabel` is an explicit header request for a private context or an account without a Setup. It first obtains actual owner readiness through the read-only cache operation, then runs the real account-pinned Tabs job. It returns detached caller-owned facts. It never persists a label, cache or device field. Normal live Setups return `setup-present` so this method cannot bypass the daily normal check. The normal visit path does not fetch a new-account label on every page load.

Actual Tabs may maintain its existing normal tab registry when serving an explicit request. This service adds no session writer. Private Tabs records remain private caller memory under the existing Tabs implementation.

The production private-header binding still needs evidence for a foreign pending-removal race through the existing session read port. That port can resume an unchecked removal. The initial read-only guard holds an already-present removal, but no native race guarantee is established here. Ordinary private `onSeen` does not enter that path. The audit binding proposal records the separate qualification requirement without changing protected session or removal code.

## Claiming dependency

The required `claim` port runs the owner's `claim(host)` for the account a tab showed. The service returns that result separately from labels, including unavailable, no-match, removal-required and unconfirmed outcomes. It does not start claiming after a failed, stale or unconfirmed label operation.

Production passes `createClaiming` from `claiming.ts` (ACC-30, ACC-46). Most hellos stop at one read of `unclaimed`, since an absent or consumed record never enters the store's lane. Otherwise each claim gets a host bound to the tab that said hello:

- Authority is that tab's signed-in account, the lease `tab:<tabId>`, this browser session and the current consent generation. Only a www tab gives authority, since YouTube Music has no ownership read, so a Music tab never spends the account's lookup. Each reread checks that the tab still exists in a normal window on the same site and that its core still answers for the same signed-in account. A closed tab, a site change, an account switch, a withdrawal, a new agreement or a new browser session makes the claim stale.
- The lookup budget is the `claimLookups` record in `storage.session`: this browser session's ID and one entry per lookup an account used. A service-worker restart keeps it, and a new browser session starts it over. An account gets one ownership lookup per browser session, and a second when the first brought no answer. A complete answer without a match uses up both. While one tab's claim runs, a hello from another tab of that account ends `checked-this-session` without a lookup. So does every hello after the budget is used, after two key reads and without entering the lane.
- Ownership goes through `readOwnedPlaylists`. It runs outside the store's lane, because the tab's first job loads the jobs file and the registrar reads consent through that lane first. The claim transaction therefore runs twice. The first run checks the setup and spends the lookup. The second repeats the checks and commits. Between them the tab is pinged with a 10-second limit, because a page that is still loading can be busy for seconds. The read sends the tab's `ownedPlaylists` job pinned to the claim's account and gives the job 10 seconds. The page answers the playlists the account owns only when YouTube's add-to list and Playlists page agree on them (`src/page/gateway.README.md`). Any other answer, a failure or an abort leaves `unclaimed` as it is and ends the claim `unavailable/ownership`.

No core runs before consent, so no tab said hello before Agree. After a note Agree that commits locally on ordinary gates, `open-tabs.ts` shows each open normal-window YouTube tab to `onSeen`, most recently used first and each account once. A tab whose core doesn't answer gets one first. A site with no feature on registers no scripts, so its tabs never say hello, and this is then the only claim path. The Agree answer doesn't wait for it, and a joined Agree skips it because a claim refuses while sync is on.

Playlist-list rows contain no ownership classification. Labels, playlist titles and cached rows prove no ownership. The live capture for ACC-35 (`tools/live-checks/claim-ownership/README.md`) settled the collaborative-playlist question: the add-to list names the maker of a collaborative playlist and the Playlists page offers no Delete for it, so it counts as not owned and a claim drops it.

## Verification status

The behavior tests and complete consumer are authored but unexecuted. They use the real Store owner and actual Tabs with deterministic local, session, clock and native job ports. The frozen cache, auto-add and registry scopes remain runtime-unqualified. Native guarantees remain unproven, privacy approval is pending, and activation is held.
