import { isAccountKey, type AccountKey } from "../../shared/model"
import { consentDeviceKeys, readConsentDevice } from "../store/consent-withdrawal"
import type { ClaimAuthority, ClaimAuthorityState, ClaimHost, ClaimOwnership, ClaimTransactionResult } from "../store/local-claim-writer"
import type { TabContext, TabNativePort } from "../tabs/ports"
import { CANDIDATE_MS } from "../tabs/tabs"

/**
 * The `storage.session` record that names this browser session and lists the accounts whose playlists it already read (ACC-46).
 * Session storage outlives a service-worker restart and ends with the browser, so the budget does too.
 */
export const claimLookupsKey = "claimLookups"
type ClaimLookups = { readonly session: string; readonly looked: readonly AccountKey[] }

/**
 * Reads which of its playlists the account signed in to `tab` owns. It runs inside the store's lane, so it reaches the tab
 * through the native tab port only. Tabs and the owner read through that same lane, so a call to either would wait for this one.
 */
export type OwnedPlaylistsRead = (authority: ClaimAuthority, tab: TabContext["tab"], signal: AbortSignal) => Promise<ClaimOwnership>

/**
 * Production has no ownership read yet, so every claim ends `unavailable/ownership` and leaves `unclaimed` as it is. ACC-35 and
 * `tools/live-checks/claim-ownership/README.md` describe the live capture that fills this function. Filling it turns claiming on.
 */
export const readOwnedPlaylists: OwnedPlaylistsRead = async () => ({ kind: "unavailable" })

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
  async function authority(context: TabContext): Promise<ClaimAuthorityState> {
    const { tab, info } = context
    if (stopped.signal.aborted || !info.signedIn || tab.incognito) return none
    const consent = await consentGeneration()
    if (!consent) return none
    const current = await ports.native.get(tab.tabId)
    if (current.kind !== "tab" || current.tab.incognito || current.tab.site !== tab.site) return none
    const ping = await ports.native.ping(tab.tabId, CANDIDATE_MS, stopped.signal)
    if (ping.kind !== "answered" || ping.result.site !== tab.site || !ping.result.signedIn || ping.result.acct !== info.acct) return none
    const session = await browserSession()
    return { kind: "ready", authority: { acct: info.acct, lease: `tab:${tab.tabId}`, browserSession: session, consentGeneration: consent, signedIn: true, incognito: false } }
  }
  const session: ClaimHost["session"] = {
    async takeLookup(claim) {
      const saved = await readLookups()
      if (!saved || saved.session !== claim.browserSession || saved.looked.includes(claim.acct)) return false
      await ports.session.set({ [claimLookupsKey]: { session: saved.session, looked: [...saved.looked, claim.acct] } })
      return true
    }
  }
  return {
    async onSeen(supplied) {
      const context: TabContext = { tab: { ...supplied.tab }, info: { ...supplied.info } }
      // Most installs never had a 1.x setup or claimed it already, so one key read keeps those hellos out of the store's lane.
      const unclaimed = (await ports.local.get(["unclaimed"])).unclaimed
      if (unclaimed === undefined) return { kind: "absent" }
      if (unclaimed === null) return { kind: "consumed" }
      // An account this browser session already looked up can't look again, so its later hellos skip the lane's full read too.
      if (context.info.signedIn && (await readLookups())?.looked.includes(context.info.acct)) return { kind: "unavailable", reason: "checked-this-session" }
      return ports.owner.claim({
        authority: {
          async read() {
            try {
              return await authority(context)
            } catch {
              return none
            }
          }
        },
        session,
        ownership: { lookup: claim => ports.ownership(claim, context.tab, stopped.signal) }
      })
    },
    dispose() {
      stopped.abort()
    }
  }
}
