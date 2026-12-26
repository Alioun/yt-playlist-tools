import { isAccountKey, type AccountKey } from "../../shared/model"
import { consentDeviceKeys, readConsentDevice } from "../store/consent-withdrawal"
import type { ClaimAuthority, ClaimAuthorityState, ClaimHost, ClaimOwnership, ClaimTransactionResult } from "../store/local-claim-writer"
import type { TabContext, TabNativePort } from "../tabs/ports"
import { CANDIDATE_MS, JOB_MS } from "../tabs/tabs"

/**
 * The `storage.session` record that names this browser session and lists the accounts whose playlists it already read (ACC-46).
 * Session storage outlives a service-worker restart and ends with the browser, so the budget does too.
 */
export const claimLookupsKey = "claimLookups"
/** `looked` names an account once per lookup it used. A complete answer without a match fills the account up to `maxLookups`. */
type ClaimLookups = { readonly session: string; readonly looked: readonly AccountKey[] }

/**
 * Reads which of its playlists the account signed in to `tab` owns. It runs outside the store's lane, because the tab's first job
 * loads the jobs file, and the registrar reads consent through that lane before it loads one.
 */
export type OwnedPlaylistsRead = (authority: ClaimAuthority, tab: TabContext["tab"], signal: AbortSignal) => Promise<ClaimOwnership>

/**
 * Production's ownership read: the tab's `ownedPlaylists` job, pinned to the claim's account, so a tab that switched account answers
 * `accountChanged`. The page owns the rule (ACC-35, `src/page/parsers/ownership.ts`). Any answer but the owned list, an abort
 * included, is `unavailable`, which leaves `unclaimed` as it is.
 */
export function readOwnedPlaylists(native: Pick<TabNativePort, "run">): OwnedPlaylistsRead {
  const unavailable: ClaimOwnership = { kind: "unavailable" }
  return async (authority, tab, signal) => {
    if (signal.aborted || tab.site !== "www") return unavailable
    try {
      const reply = await native.run(tab.tabId, { job: { kind: "ownedPlaylists" }, acct: authority.acct }, JOB_MS, signal)
      if (signal.aborted || reply.kind !== "answered" || !reply.result.ok) return unavailable
      return { kind: "owned", authority, ownedPlaylistIds: new Set(reply.result.data) }
    } catch {
      return unavailable
    }
  }
}

/** One lookup, and one more when the first brought no answer, as on a slow computer (ACC-46). */
const maxLookups = 2
const authorityParts = ["acct", "lease", "browserSession", "consentGeneration"] as const

export type ClaimingPorts = {
  readonly owner: { claim(host: ClaimHost): Promise<ClaimTransactionResult> }
  readonly native: Pick<TabNativePort, "get" | "ping">
  readonly local: { get(keys: readonly string[]): Promise<Readonly<Record<string, unknown>>> }
  readonly session: { get(key: string): Promise<Readonly<Record<string, unknown>>>; set(items: Readonly<Record<string, ClaimLookups>>): Promise<void> }
  readonly ownership: OwnedPlaylistsRead
  /** A fresh browser-session ID, minted when session storage holds none. */
  readonly newSession: () => string
}
export type ClaimingRun = {
  onSeen(context: TabContext): Promise<ClaimTransactionResult>
  dispose(): void
}

function parseLookups(raw: unknown): ClaimLookups | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return
  const { session, looked } = raw as Record<string, unknown>
  if (typeof session !== "string" || !session || !Array.isArray(looked) || !looked.every(isAccountKey)) return
  return { session, looked: [...looked] }
}

/**
 * Production claiming (ACC-30, ACC-46). Each claim runs on the owner with a host bound to the tab that saw the account. Its
 * authority is that tab's signed-in account, a lease on that tab, this browser session and the current consent, so a tab that
 * closes, leaves its site or switches account, a new browser session, and a withdrawal or new agreement all make the claim stale.
 */
export function createClaiming(ports: ClaimingPorts): ClaimingRun {
  const stopped = new AbortController()
  const none: ClaimAuthorityState = { kind: "unavailable" }
  async function readLookups(): Promise<ClaimLookups | undefined> {
    return parseLookups((await ports.session.get(claimLookupsKey))[claimLookupsKey])
  }
  async function browserSession(): Promise<string> {
    const saved = await readLookups()
    if (saved) return saved.session
    const session = ports.newSession()
    await ports.session.set({ [claimLookupsKey]: { session, looked: [] } })
    return session
  }
  // A withdrawal clears consent. A new agreement stamps its own `at` and, once a withdrawal wrote the control record, a later generation.
  async function consentGeneration(): Promise<string | undefined> {
    const read = readConsentDevice(await ports.local.get([...consentDeviceKeys]))
    if (read.kind !== "supported" || read.device.consent === null || (read.control !== null && read.control.state.kind !== "agreed")) return
    return `${read.control?.generation ?? 0}:${read.device.consent.v}:${read.device.consent.at}`
  }
  async function authority(context: TabContext, pingMs = CANDIDATE_MS): Promise<ClaimAuthorityState> {
    const { tab, info } = context
    // Only YouTube's www pages answer the ownership read, so a Music tab never spends one of the account's lookups (ACC-46).
    if (stopped.signal.aborted || !info.signedIn || tab.incognito || tab.site !== "www") return none
    const consent = await consentGeneration()
    if (!consent) return none
    const current = await ports.native.get(tab.tabId)
    if (current.kind !== "tab" || current.tab.incognito || current.tab.site !== tab.site) return none
    const ping = await ports.native.ping(tab.tabId, pingMs, stopped.signal)
    if (ping.kind !== "answered" || ping.result.site !== tab.site || !ping.result.signedIn || ping.result.acct !== info.acct) return none
    const session = await browserSession()
    return { kind: "ready", authority: { acct: info.acct, lease: `tab:${tab.tabId}`, browserSession: session, consentGeneration: consent, signedIn: true, incognito: false } }
  }
  const spent = (saved: ClaimLookups | undefined, acct: AccountKey) => (saved?.looked.filter(looked => looked === acct).length ?? 0) >= maxLookups
  async function writeLookup(claim: ClaimAuthority): Promise<boolean> {
    const saved = await readLookups()
    if (!saved || saved.session !== claim.browserSession || spent(saved, claim.acct)) return false
    await ports.session.set({ [claimLookupsKey]: { session: saved.session, looked: [...saved.looked, claim.acct] } })
    return true
  }
  let lastSpend: Promise<unknown> = Promise.resolve()
  /** One write at a time, since a finished claim marks its account while another account's claim spends a lookup. */
  function spendLookup(claim: ClaimAuthority): Promise<boolean> {
    const spend = lastSpend.then(() => writeLookup(claim))
    lastSpend = spend.catch(() => undefined)
    return spend
  }
  /** Accounts with a claim under way, so a second tab's hello doesn't spend the other lookup beside it. */
  const claimingNow = new Set<AccountKey>()
  return {
    async onSeen(supplied) {
      const context: TabContext = { tab: { ...supplied.tab }, info: { ...supplied.info } }
      // Most installs never had a 1.x setup or claimed it already, so one key read keeps those hellos out of the store's lane.
      const unclaimed = (await ports.local.get(["unclaimed"])).unclaimed
      if (unclaimed === undefined) return { kind: "absent" }
      if (unclaimed === null) return { kind: "consumed" }
      // An account that can't look again skips the lane's full read too.
      if (context.info.signedIn && spent(await readLookups(), context.info.acct)) return { kind: "unavailable", reason: "checked-this-session" }
      const seen: ClaimHost["authority"] = {
        async read() {
          try {
            return await authority(context)
          } catch {
            return none
          }
        }
      }
      let held: AccountKey | undefined
      // The first run checks that there is something to claim and spends the lookup. The second checks it all again and commits.
      let due: ClaimAuthority | undefined
      try {
        const checked = await ports.owner.claim({
          authority: seen,
          session: {
            async takeLookup(claim) {
              if (claimingNow.has(claim.acct)) return false
              claimingNow.add((held = claim.acct))
              return spendLookup(claim)
            }
          },
          ownership: {
            async lookup(claim) {
              due = claim
              return { kind: "unavailable" }
            }
          }
        })
        if (!due) return checked
        const claim = due
        const owned = await ports.ownership(claim, context.tab, stopped.signal)
        // The page may still be busy with its first load. This check runs outside the store's lane, so it can wait as long as a job.
        const current = await authority(context, JOB_MS).catch(() => none)
        if (current.kind !== "ready" || authorityParts.some(part => current.authority[part] !== claim[part])) return { kind: "unavailable", reason: "stale" }
        const result = await ports.owner.claim({ authority: seen, session: { takeLookup: async () => true }, ownership: { lookup: async () => owned } })
        // A complete answer without a match is final.
        if (result.kind === "no-match") await spendLookup(claim)
        return result
      } finally {
        if (held) claimingNow.delete(held)
      }
    },
    dispose() {
      stopped.abort()
    }
  }
}
