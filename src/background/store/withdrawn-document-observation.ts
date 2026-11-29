import { isJsonValue, type JsonObject } from "../../shared/contracts/json"
import { documentKey, parseDocumentKey, decodeSyncState, type AccountKey, type PlaylistId } from "../../shared/model"
import { detachAgreement } from "./consent-agreement"
import { consentObject, sameConsentValue as same, freezeConsentValue } from "./consent-withdrawal"
import type { RecoveryHost } from "./interim-recovery-execution"
import { interimConversionKey, isInterimSourceKey, isInterimCanonicalKey, type InterimPersistenceSnapshot } from "./interim-persistence"
import { planSyncWrite } from "./sync-write-admission"
import { readSyncDocument } from "./sync-codec"
import { prepareFirstEditHistory } from "./first-edit-provenance"
import type { ClaimAuthority } from "./local-claim-writer"
import { recoveryHistory, type PlaylistRestoreEffect, type FilterReplacementEffect } from "./interim-recovery-record"

export type ObservationSource = {
  observe(): Promise<Readonly<Record<string, unknown>>>
  observeRetainedAgreement?(): Promise<InterimPersistenceSnapshot | undefined>
  revision(): number
  stopped(): boolean
  observationEpoch(): number
  readonly host: RecoveryHost
}
export type ObservationFailure = { readonly kind: "different" | "authority" | "stopped" } | { readonly kind: "read-failed"; readonly error: unknown }

function json(raw: unknown): JsonObject {
  if (!consentObject(raw)) throw new TypeError("Expected complete JSON object")
  return detachAgreement(raw)
}
export type Observation = { readonly records: JsonObject; readonly snapshot: InterimPersistenceSnapshot; readonly revision: number; readonly epoch: number }
export class ObservationError extends Error {
  constructor(readonly observation: ObservationFailure) {
    super(observation.kind)
  }
}
export function stop(deps: Pick<ObservationSource, "stopped">) {
  if (deps.stopped()) throw new ObservationError({ kind: "stopped" })
}
export async function observe(deps: ObservationSource): Promise<Observation> {
  stop(deps)
  const first = await deps.observe()
  stop(deps)
  if (!consentObject(first) || deps.host.kind !== "fixture" || !deps.observeRetainedAgreement) throw new ObservationError({ kind: "different" })
  const records = json(first),
    explicit = await deps.host.snapshot.read()
  stop(deps)
  const snapshot = await deps.observeRetainedAgreement()
  stop(deps)
  const revision = deps.revision(),
    second = await deps.observe()
  stop(deps)
  if (
    !snapshot ||
    !isJsonValue(explicit) ||
    !same(explicit, { retained: snapshot, history: recoveryHistory(records) }) ||
    !same(records, second) ||
    revision !== deps.revision() ||
    !same(snapshot.source, Object.fromEntries(Object.entries(records).filter(([key]) => isInterimSourceKey(key)))) ||
    !same(snapshot.canonical, Object.fromEntries(Object.entries(records).filter(([key]) => isInterimCanonicalKey(key)))) ||
    !same(snapshot.checkpoint, { kind: "present", value: records[interimConversionKey] })
  )
    throw new ObservationError({ kind: "different" })
  return { records: freezeConsentValue(records), snapshot: freezeConsentValue(snapshot), revision, epoch: deps.observationEpoch() }
}
export type AuthorityTracker = { revision: number; authority?: unknown; ownership?: unknown }
export async function authorize(deps: Pick<ObservationSource, "host" | "stopped">, acct: AccountKey, playlist: PlaylistId, tracker: AuthorityTracker): Promise<ClaimAuthority> {
  const host = deps.host
  if (host.kind !== "fixture") throw new ObservationError({ kind: "authority" })
  async function read() {
    stop(deps)
    const raw: unknown = await (host.kind === "fixture" ? host.authority.read() : undefined)
    stop(deps)
    if (tracker.authority !== undefined && !same(tracker.authority, raw)) tracker.revision++
    tracker.authority = isJsonValue(raw) ? detachAgreement(raw) : null
    if (!consentObject(raw) || raw.kind !== "ready" || !consentObject(raw.authority)) throw new ObservationError({ kind: "authority" })
    const a = raw.authority,
      key = typeof a.acct === "string" ? parseDocumentKey(`doc:setup:${a.acct}`) : undefined
    if (
      key?.kind !== "setup" ||
      key.acct !== acct ||
      a.signedIn !== true ||
      a.incognito !== false ||
      typeof a.lease !== "string" ||
      !a.lease.trim() ||
      typeof a.browserSession !== "string" ||
      !a.browserSession.trim() ||
      typeof a.consentGeneration !== "string" ||
      !a.consentGeneration.trim()
    )
      throw new ObservationError({ kind: "authority" })
    return { acct: key.acct, lease: a.lease, browserSession: a.browserSession, consentGeneration: a.consentGeneration, signedIn: true, incognito: false } satisfies ClaimAuthority
  }
  const first = await read(),
    at = tracker.revision
  stop(deps)
  const owned = await host.ownership.lookup(detachAgreement(first))
  stop(deps)
  const evidence = owned.kind === "fixture-owned" ? { authority: json(owned.authority), ids: [...owned.ownedPlaylistIds].sort(), lineage: Object.hasOwn(owned, "lineage") } : { kind: "unavailable" }
  if (tracker.ownership !== undefined && !same(tracker.ownership, evidence)) tracker.revision++
  tracker.ownership = detachAgreement(evidence)
  const second = await read()
  if (
    owned.kind !== "fixture-owned" ||
    Object.hasOwn(owned, "lineage") ||
    !same(owned.authority, first) ||
    ![...owned.ownedPlaylistIds].includes(playlist) ||
    !same(first, second) ||
    at !== tracker.revision
  )
    throw new ObservationError({ kind: "authority" })
  return first
}
export function failure(error: unknown): ObservationFailure {
  return error instanceof ObservationError ? error.observation : { kind: "read-failed", error }
}
export function validateSyncedDocument(records: JsonObject, remote: JsonObject, effect: FilterReplacementEffect | PlaylistRestoreEffect) {
  if (effect.admission.kind !== "synced") return
  const key = effect.key
  const logical = { ...records, [documentKey(key)]: effect.before }
  if (effect.history.before.kind === "present") logical.sync = effect.history.before.raw
  else delete logical.sync
  const plan = planSyncWrite({ local: logical, sync: remote, intent: { kind: "changed-batch", documents: [{ key, document: effect.after }] } })
  if (plan.kind !== "planned" || effect.scope.kind !== "syncing-browsers" || effect.admission.joined !== effect.scope.joined || effect.history.before.kind !== "present")
    throw new ObservationError({ kind: "different" })
  const state = decodeSyncState(effect.history.before.raw)
  if (state.joined !== effect.admission.joined) throw new ObservationError({ kind: "different" })
  const pushed = { ...state.pushed }
  for (const repair of plan.repairs) Object.defineProperty(pushed, repair.name, { value: repair.gen, enumerable: true, configurable: true, writable: true })
  const repaired = { ...effect.history.before.raw, pushed },
    history = prepareFirstEditHistory({ history: { kind: "present", raw: repaired }, syncOn: true })
  const expected = history.kind === "set" ? { kind: "present", raw: history.sync } : history.kind === "unchanged" ? { kind: "present", raw: repaired } : undefined
  if (!same(expected, effect.history.after)) throw new ObservationError({ kind: "different" })
  for (const repair of effect.admission.requiredRepairs) {
    const repairKey = parseDocumentKey(repair.name)
    if (!repairKey || !same(repairKey, repair.key)) throw new ObservationError({ kind: "different" })
    const found = readSyncDocument({ key: repairKey, items: Object.entries(remote).map(([key, value]) => ({ key, value })) })
    if ((found.kind !== "value" && found.kind !== "deleted") || !same(found.json, repair.document) || found.json.gen !== repair.gen) throw new ObservationError({ kind: "different" })
  }
}
export function confirmDocumentObservation(before: Observation, after: Observation, final: Observation, authority: ClaimAuthority, chosen: ClaimAuthority, revision: number, capturedRevision: number) {
  if (!same(authority, chosen) || revision !== capturedRevision) throw new ObservationError({ kind: "authority" })
  if (!same(after.records, final.records) || after.revision !== final.revision || after.epoch !== final.epoch || final.epoch !== before.epoch) throw new ObservationError({ kind: "different" })
}
export type PlaylistAuthorityTracker = { revision: number; accounts?: readonly ClaimAuthority[] | null; ownership?: unknown }
export async function readPlaylistAccounts(deps: Pick<ObservationSource, "host" | "stopped">, tracker: PlaylistAuthorityTracker): Promise<readonly ClaimAuthority[]> {
  stop(deps)
  if (deps.host.kind !== "fixture") throw new ObservationError({ kind: "authority" })
  const raw: unknown = await deps.host.accounts.read()
  stop(deps)
  const accounts: ClaimAuthority[] = [],
    ids = new Set<string>()
  let valid = Array.isArray(raw)
  if (Array.isArray(raw))
    for (const value of raw) {
      if (
        !consentObject(value) ||
        typeof value.acct !== "string" ||
        value.signedIn !== true ||
        value.incognito !== false ||
        typeof value.lease !== "string" ||
        !value.lease.trim() ||
        typeof value.browserSession !== "string" ||
        !value.browserSession.trim() ||
        typeof value.consentGeneration !== "string" ||
        !value.consentGeneration.trim() ||
        ids.has(value.acct)
      ) {
        valid = false
        break
      }
      const key = parseDocumentKey(`doc:setup:${value.acct}`)
      if (key?.kind !== "setup") {
        valid = false
        break
      }
      ids.add(value.acct)
      accounts.push({ acct: key.acct, lease: value.lease, browserSession: value.browserSession, consentGeneration: value.consentGeneration, signedIn: true, incognito: false })
    }
  accounts.sort((a, b) => (a.acct < b.acct ? -1 : a.acct > b.acct ? 1 : 0))
  const observed = valid ? accounts : null
  if (tracker.accounts !== undefined && !same(tracker.accounts, observed)) tracker.revision++
  tracker.accounts = detachAgreement(observed)
  if (!valid) throw new ObservationError({ kind: "authority" })
  return accounts
}
export async function authorizePlaylist(deps: Pick<ObservationSource, "host" | "stopped">, acct: AccountKey, playlist: PlaylistId, tracker: PlaylistAuthorityTracker): Promise<ClaimAuthority> {
  const host = deps.host
  if (host.kind !== "fixture") throw new ObservationError({ kind: "authority" })
  const accounts = await readPlaylistAccounts(deps, tracker),
    first = accounts.find(row => row.acct === acct),
    revision = tracker.revision
  if (!first) throw new ObservationError({ kind: "authority" })
  stop(deps)
  const owned = await host.ownership.lookup(detachAgreement(first))
  stop(deps)
  const evidence = owned.kind === "fixture-owned" ? { authority: json(owned.authority), ids: [...owned.ownedPlaylistIds].sort(), lineage: Object.hasOwn(owned, "lineage") } : { kind: "unavailable" }
  if (tracker.ownership !== undefined && !same(tracker.ownership, evidence)) tracker.revision++
  tracker.ownership = detachAgreement(evidence)
  const second = await readPlaylistAccounts(deps, tracker)
  if (
    owned.kind !== "fixture-owned" ||
    Object.hasOwn(owned, "lineage") ||
    !same(owned.authority, first) ||
    ![...owned.ownedPlaylistIds].includes(playlist) ||
    !same(accounts, second) ||
    revision !== tracker.revision
  )
    throw new ObservationError({ kind: "authority" })
  return first
}
