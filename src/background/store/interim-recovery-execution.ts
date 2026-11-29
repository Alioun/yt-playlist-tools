import { coversArchivedSource, readCanonicalAuthorityRecord } from "./interim-canonical-authority"
import { isJsonValue, type JsonObject } from "../../shared/contracts/json"
import {
  CONSENT_VERSION,
  DOCUMENT_VERSION,
  STORAGE_SCHEMA_VERSION,
  decodeDevice,
  decodeSyncState,
  documentKey,
  parseDocumentKey,
  type AccountKey,
  type PlaylistId,
  type Filter
} from "../../shared/model"
import type { Snapshot } from "../../shared/model/settings-view"
import type { UiOrigin } from "./account-removal-execution"
import type { ClaimAuthority, ClaimAuthorityState } from "./local-claim-writer"
import { agreementOrigin, detachAgreement, freezeAgreement } from "./consent-agreement"
import { retainedInstallationDifference, type ConfirmedRetainedAgreementV2 } from "./interim-installation"
import {
  interimConversionKey,
  isInterimCanonicalKey,
  isInterimSourceKey,
  readRetainedCheckpoint,
  retainedCheckpointDifference,
  type InterimPersistenceSnapshot,
  type StoreStartupHost
} from "./interim-persistence"
import { openInterimRecoveryReview, type RecoveryItemId, type RecoveryReviewView } from "./interim-recovery-review"
import { prepareFirstEditHistory, type StoredEditHistory } from "./first-edit-provenance"
import { planSyncWrite, sameSyncJson, type SyncDocumentRecord } from "./sync-write-admission"
import { readSyncDocument } from "./sync-codec"
import { pendingSyncJoinKey, readSyncJoinCheckpoint } from "./sync-join-persistence"
import type { LocalWriteStorage, SyncStorage } from "./local-filter-writer"
import { pendingAccountRemovalKey } from "./account-removal-record"
import {
  stored,
  startingCanonical,
  recoveryRetained,
  validateDiscardResolution,
  recoveryLocatorIdentity,
  resolutions,
  validateEffect,
  documentResolution,
  documentPending,
  effectKey,
  resolutionItem,
  unavailable,
  recoveryHistory,
  deriveHistory,
  selectedPlaylist,
  observation,
  selectedOccurrence,
  restoreDestination,
  selectedFilter,
  replacement,
  archiveRetained,
  retainedRecoveryDifference,
  type RecoveryScope,
  type RecoveryUnavailable,
  type RetainedRecoveryV4,
  type InstalledRetainedV3,
  type RecoveryOverlay,
  type RecoveryResolution,
  type RecoveryStoredObject,
  type RecoveryCheckpoint,
  type RecoveryLocator,
  type RecoveryFilterKey,
  type RecoverySetupKey,
  type RecoveryDocumentEffect,
  type RecoveryDiscardResolution,
  type PlaylistRestoreEffect,
  type FilterReplacementEffect,
  type RetainedCanonicalAuthorityV5
} from "./interim-recovery-record"

export type RecoveryCapture = { readonly kind: "interim-recovery-capture" }
export type PlaylistDestinationChoice = { readonly kind: "interim-playlist-destination-choice" }
export type PlaylistOwnerDestination = { readonly acct: AccountKey; readonly status: "available" | "already-present" | "no-setup" | "deleted" | "newer-version" | "invalid" }
export type PlaylistRestorePreparation =
  | {
      readonly kind: "destination-required"
      readonly choice: PlaylistDestinationChoice
      readonly item: RecoveryItemId
      readonly entry: { readonly pl: PlaylistId; readonly takes: "videos" }
      readonly owners: readonly PlaylistOwnerDestination[]
      readonly scope: RecoveryScope
    }
  | RecoveryUnavailable
  | RecoveryRefusal
  | { readonly kind: "failed"; readonly stage: "prepare"; readonly error: unknown }
export type FilterReplacementConfirmation = { readonly kind: "interim-filter-replacement-confirmation" }
export type RecoveryOwnership =
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "fixture-owned"
      readonly authority: ClaimAuthority
      readonly ownedPlaylistIds: ReadonlySet<PlaylistId>
    }
export type RecoverySnapshot = { readonly retained: InterimPersistenceSnapshot; readonly history: StoredEditHistory }
export type RecoveryHost =
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "fixture"
      readonly snapshot: { read(): Promise<RecoverySnapshot> }
      readonly authority: { read(): Promise<ClaimAuthorityState> }
      readonly accounts: { read(): Promise<readonly ClaimAuthority[]> }
      readonly ownership: { lookup(authority: ClaimAuthority): Promise<RecoveryOwnership> }
    }
export type RecoveryRefusal = { readonly kind: "refused"; readonly reason: "private" | "invalid" | "sync-full" | "update-needed" }
export type RecoveryWrite = { readonly kind: "resolved" } | { readonly kind: "rejected"; readonly error: unknown }
export type RecoveryStage = "accept" | "documents" | "record"
export type RecoveryTransactionResult =
  | {
      readonly kind: "committed"
      readonly item: RecoveryItemId
      readonly activation: "held" | "canonical"
      readonly mutations: readonly { readonly stage: RecoveryStage; readonly write: RecoveryWrite }[]
    }
  | RecoveryUnavailable
  | RecoveryRefusal
  | { readonly kind: "failed"; readonly stage: "before-set"; readonly error: unknown }
  | { readonly kind: "failed"; readonly stage: RecoveryStage; readonly write: Extract<RecoveryWrite, { kind: "rejected" }> }
  | {
      readonly kind: "unconfirmed"
      readonly stage: RecoveryStage
      readonly write: RecoveryWrite
      readonly cause: { readonly kind: "authority" | "readback" | "stopped" } | { readonly kind: "read-failed"; readonly error: unknown }
    }
export type RecoveryRead =
  | {
      readonly kind: "review"
      readonly capture: RecoveryCapture
      readonly view: RecoveryReviewView
      readonly resolved: readonly RecoveryItemId[]
      readonly discarded: readonly RecoveryItemId[]
      readonly activation: "held" | "canonical"
    }
  | { readonly kind: "pending"; readonly item: RecoveryItemId; readonly action: "resume-accepted-filter-replacement" | "resume-accepted-playlist-restore"; readonly activation: "held" | "canonical" }
  | RecoveryUnavailable
export type RecoveryPreparation =
  | {
      readonly kind: "confirmation-required"
      readonly confirmation: FilterReplacementConfirmation
      readonly item: RecoveryItemId
      readonly acct: AccountKey
      readonly playlist: PlaylistId
      readonly current: Snapshot<Filter>
      readonly retained: Snapshot<Filter>
      readonly scope: RecoveryScope
    }
  | RecoveryUnavailable
  | RecoveryRefusal
  | { readonly kind: "failed"; readonly stage: "prepare"; readonly error: unknown }

function object(raw: unknown): raw is JsonObject {
  return raw !== null && typeof raw === "object" && !Array.isArray(raw) && isJsonValue(raw)
}
function json(raw: unknown): JsonObject {
  if (!object(raw)) throw new TypeError("Recovery requires a JSON object")
  return detachAgreement(raw)
}
function same(a: unknown, b: unknown): boolean {
  return isJsonValue(a) && isJsonValue(b) && sameSyncJson(a, b)
}
function exact(raw: JsonObject, keys: readonly string[]): boolean {
  return Object.keys(raw).length === keys.length && keys.every(key => Object.hasOwn(raw, key))
}
export function readRetainedRecovery(raw: unknown): { readonly kind: "recovery"; readonly checkpoint: Snapshot<RetainedRecoveryV4> } | { readonly kind: "invalid" } {
  const invalid = { kind: "invalid" } as const
  try {
    if (
      !object(raw) ||
      raw.v !== 4 ||
      raw.kind !== "retained-interim" ||
      !object(raw.basis) ||
      !exact(raw.basis, ["checkpoint", "history"]) ||
      !object(raw.basis.checkpoint) ||
      ![2, 3].includes(Number(raw.basis.checkpoint.v)) ||
      !Array.isArray(raw.resolutions) ||
      !object(raw.pending)
    )
      return invalid
    const read = readRetainedCheckpoint(raw.basis.checkpoint),
      history = stored(raw.basis.history)
    let basisCheckpoint: Snapshot<ConfirmedRetainedAgreementV2 | InstalledRetainedV3>
    if (read.kind === "agreement" && read.checkpoint.agreement.kind === "confirmed") basisCheckpoint = { ...read.checkpoint, agreement: { ...read.checkpoint.agreement, kind: "confirmed" } }
    else if (read.kind === "installation" && read.checkpoint.installation.kind === "installed")
      basisCheckpoint = { ...read.checkpoint, installation: { ...read.checkpoint.installation, kind: "installed" } }
    else return invalid
    const canonical = startingCanonical(basisCheckpoint)
    if (!canonical || !history) return invalid
    const device = decodeDevice(canonical.device)
    if (device.consent?.v !== CONSENT_VERSION) return invalid
    if (history.kind === "absent") {
      if (device.syncOn) return invalid
    } else {
      const state = decodeSyncState(history.raw)
      if (device.syncOn ? state.joined === null || !["ok", "full", "update-needed"].includes(state.status) : state.status !== "off") return invalid
    }
    const original = recoveryRetained(basisCheckpoint)
    if (
      read.kind === "installation" &&
      retainedInstallationDifference({
        checkpoint: read.checkpoint,
        history,
        current: {
          source: json(original.source),
          canonical,
          checkpoint: { kind: "present", value: read.checkpoint },
          historicalAuthorization: original.historicalAuthorization,
          priorCredentialPresence: original.priorCredentialPresence
        }
      })
    )
      return invalid
    let overlay: RecoveryOverlay = { canonical, history }
    const resolutions: RecoveryResolution[] = [],
      locators = new Set<string>()
    for (const resolution of raw.resolutions) {
      const discard = validateDiscardResolution(resolution, original, overlay.canonical)
      if (discard) {
        const identity = recoveryLocatorIdentity(discard.item)
        if (locators.has(identity)) return invalid
        locators.add(identity)
        resolutions.push(discard)
        continue
      }
      if (!object(resolution) || !exact(resolution, ["kind", "effect"]) || (resolution.kind !== "filter-replaced" && resolution.kind !== "playlist-restored")) return invalid
      const effect = validateEffect(resolution.effect, original, overlay)
      if (!effect || resolution.kind !== documentResolution(effect).kind || locators.has(recoveryLocatorIdentity(effect.item))) return invalid
      locators.add(recoveryLocatorIdentity(effect.item))
      resolutions.push(documentResolution(effect))
      overlay = { canonical: { ...overlay.canonical, [documentKey(effect.key)]: effect.after }, history: effect.history.after }
    }
    let pending: RetainedRecoveryV4["pending"]
    if (raw.pending.kind === "none" && exact(raw.pending, ["kind"])) pending = { kind: "none" }
    else if ((raw.pending.kind === "filter-replacement" || raw.pending.kind === "playlist-restore") && exact(raw.pending, ["kind", "effect"])) {
      const effect = validateEffect(raw.pending.effect, original, overlay)
      if (!effect || raw.pending.kind !== effect.kind || locators.has(recoveryLocatorIdentity(effect.item))) return invalid
      pending = documentPending(effect)
    } else return invalid
    const checkpoint: unknown = { ...raw, v: 4, kind: "retained-interim", basis: { checkpoint: basisCheckpoint, history }, resolutions, pending }
    return { kind: "recovery", checkpoint: freezeAgreement(checkpoint) as Snapshot<RetainedRecoveryV4> }
  } catch {
    return invalid
  }
}

function resolvedItems(checkpoint: RecoveryCheckpoint): readonly RecoveryLocator[] {
  return resolutions(checkpoint).map(resolutionItem)
}
type Observation = {
  readonly kind: "observation"
  readonly records: JsonObject
  readonly retained: InterimPersistenceSnapshot
  readonly history: RecoveryStoredObject
  readonly checkpoint: RecoveryCheckpoint
  readonly scope: RecoveryScope
}
type OwnershipProof = { readonly kind: "filter" | "playlist"; readonly playlist: PlaylistId }
type MutationProof = OwnershipProof | { readonly kind: "discard" }
type Authorized = { readonly kind: "authorized"; readonly authority: ClaimAuthority; readonly revision: string }
type ExecutionDependencies = {
  readonly local: LocalWriteStorage
  readonly sync: SyncStorage
  readonly startup: StoreStartupHost | undefined
  readonly host: RecoveryHost
  readonly blocked: () => RecoveryUnavailable | undefined
  readonly revision: () => number
  readonly checkpoint: () => unknown
  readonly save: (checkpoint: Snapshot<RetainedRecoveryV4 | RetainedCanonicalAuthorityV5>) => void
  readonly barrier: () => void
  readonly now: () => number
  readonly generation: () => string
  readonly repairHistory: (raw: JsonObject, repairs: readonly SyncDocumentRecord[]) => JsonObject | undefined
}

// The owner calls these methods only on its existing lane. Cancellation revokes a capability synchronously.
export function createInterimRecoveryExecution(deps: ExecutionDependencies) {
  type Capture = { readonly observation: Observation; readonly revision: string; readonly captureId: string }
  type Confirmation = Capture & { readonly origin: UiOrigin; readonly item: RecoveryItemId; readonly authority: ClaimAuthority }
  type Choice = Capture & { readonly origin: UiOrigin; readonly item: RecoveryItemId; readonly owners: readonly ClaimAuthority[] }
  const captures = new WeakMap<RecoveryCapture, Capture>(),
    confirmations = new WeakMap<FilterReplacementConfirmation, Confirmation>()
  const choices = new WeakMap<PlaylistDestinationChoice, Choice>()
  let serial = 0,
    authorityRevision = 0,
    authorityObserved: unknown,
    accountsObserved: unknown
  const ownershipObserved = new Map<AccountKey, unknown>()
  const revision = () => `${deps.revision()}:${authorityRevision}`
  const host = deps.host
  function blocked(): RecoveryUnavailable | undefined {
    return deps.blocked() ?? (!deps.startup ? unavailable("startup") : host.kind !== "fixture" ? unavailable("recovery-host") : undefined)
  }
  function originRefusal(origin: UiOrigin): RecoveryRefusal | undefined {
    return !agreementOrigin(origin) ? { kind: "refused", reason: "invalid" } : origin.incognito ? { kind: "refused", reason: "private" } : undefined
  }
  async function readAuthority(): Promise<ClaimAuthorityState> {
    if (deps.blocked()) return { kind: "unavailable" }
    if (host.kind !== "fixture") return { kind: "unavailable" }
    const raw = await host.authority.read()
    if (authorityObserved !== undefined && !same(authorityObserved, raw)) authorityRevision++
    authorityObserved = isJsonValue(raw) ? detachAgreement(raw) : null
    if (!object(raw) || raw.kind !== "ready" || !object(raw.authority)) return { kind: "unavailable" }
    const a = raw.authority
    if (
      typeof a.acct !== "string" ||
      parseDocumentKey(`doc:setup:${a.acct}`)?.kind !== "setup" ||
      a.signedIn !== true ||
      a.incognito !== false ||
      ![a.lease, a.browserSession, a.consentGeneration].every(value => typeof value === "string" && value.trim())
    )
      return { kind: "unavailable" }
    return detachAgreement(raw)
  }
  async function readAccounts(): Promise<readonly ClaimAuthority[] | RecoveryUnavailable> {
    const stopped = deps.blocked()
    if (stopped) return stopped
    if (host.kind !== "fixture") return unavailable("recovery-host")
    const raw: unknown = await host.accounts.read()
    const accounts: ClaimAuthority[] = [],
      identities = new Set<string>()
    let valid = Array.isArray(raw)
    if (Array.isArray(raw))
      for (const value of raw) {
        if (
          !object(value) ||
          typeof value.acct !== "string" ||
          value.signedIn !== true ||
          value.incognito !== false ||
          ![value.lease, value.browserSession, value.consentGeneration].every(part => typeof part === "string" && part.trim()) ||
          identities.has(value.acct)
        ) {
          valid = false
          break
        }
        const key = parseDocumentKey(`doc:setup:${value.acct}`)
        if (key?.kind !== "setup" || typeof value.lease !== "string" || typeof value.browserSession !== "string" || typeof value.consentGeneration !== "string") {
          valid = false
          break
        }
        identities.add(value.acct)
        accounts.push({ acct: key.acct, lease: value.lease, browserSession: value.browserSession, consentGeneration: value.consentGeneration, signedIn: true, incognito: false })
      }
    accounts.sort((a, b) => (a.acct < b.acct ? -1 : a.acct > b.acct ? 1 : 0))
    const observed = valid ? accounts : null
    if (accountsObserved !== undefined && !same(accountsObserved, observed)) authorityRevision++
    accountsObserved = detachAgreement(observed)
    return valid ? accounts : unavailable("authority")
  }
  async function accountAuthority(acct: AccountKey, plural: boolean): Promise<ClaimAuthorityState> {
    if (!plural) return readAuthority()
    const accounts = await readAccounts()
    if (!Array.isArray(accounts)) return { kind: "unavailable" }
    const authority = accounts.find(account => account.acct === acct)
    return authority ? { kind: "ready", authority } : { kind: "unavailable" }
  }
  async function authorize(acct: AccountKey, playlist: PlaylistId, plural = false): Promise<Authorized | RecoveryUnavailable> {
    if (host.kind !== "fixture") return unavailable("recovery-host")
    const first = await accountAuthority(acct, plural),
      beforeLookup = blocked()
    if (beforeLookup) return beforeLookup
    if (first.kind !== "ready" || first.authority.acct !== acct) return unavailable("authority")
    const captured = detachAgreement(first.authority)
    const owned = await host.ownership.lookup(detachAgreement(captured))
    const evidence =
      owned.kind === "fixture-owned" ? { authority: detachAgreement(owned.authority), ids: [...owned.ownedPlaylistIds].sort(), lineage: Object.hasOwn(owned, "lineage") } : { kind: "unavailable" }
    const authorized = owned.kind === "fixture-owned" && !Object.hasOwn(owned, "lineage") && same(evidence.authority, captured) && evidence.ids?.includes(playlist)
    if (ownershipObserved.has(acct) && !same(ownershipObserved.get(acct), evidence)) authorityRevision++
    ownershipObserved.set(acct, detachAgreement(evidence))
    const second = await accountAuthority(acct, plural),
      afterLookup = blocked()
    if (afterLookup) return afterLookup
    if (second.kind !== "ready" || !same(second.authority, captured)) return unavailable("authority")
    if (!authorized) return unavailable("ownership")
    return { kind: "authorized", authority: captured, revision: revision() }
  }
  async function observe(): Promise<Observation | RecoveryUnavailable> {
    const stopped = blocked()
    if (stopped) return stopped
    if (!deps.startup || host.kind !== "fixture") return unavailable("recovery-host")
    const raw = await deps.local.get(null)
    if (!object(raw)) return unavailable("inventory")
    const records = detachAgreement(raw)
    const beforeSnapshot = blocked()
    if (beforeSnapshot) return beforeSnapshot
    const explicitRaw = await host.snapshot.read()
    if (!isJsonValue(explicitRaw)) return unavailable("inventory")
    const explicit = detachAgreement(explicitRaw),
      retainedRaw = await deps.startup.readInterimSnapshot()
    if (!isJsonValue(retainedRaw)) return unavailable("inventory")
    const retained = detachAgreement(retainedRaw)
    const afterSnapshot = blocked()
    if (afterSnapshot) return afterSnapshot
    const selected = (keep: (key: string) => boolean) => Object.fromEntries(Object.entries(records).filter(([key]) => keep(key)))
    const present = Object.hasOwn(records, interimConversionKey) ? { kind: "present", value: records[interimConversionKey] } : { kind: "absent" }
    const history = recoveryHistory(records)
    if (
      !history ||
      !same(explicit, { retained, history }) ||
      !same(selected(isInterimSourceKey), retained.source) ||
      !same(selected(isInterimCanonicalKey), retained.canonical) ||
      !same(present, retained.checkpoint)
    )
      return unavailable("stale")
    if (Object.hasOwn(records, pendingAccountRemovalKey)) return unavailable("pending-removal")
    const join = readSyncJoinCheckpoint(records[pendingSyncJoinKey])
    if (join.kind !== "absent" && !(join.kind === "valid" && join.checkpoint.phase === "off")) return unavailable("pending-join")
    const read = readRetainedCheckpoint(records[interimConversionKey])
    if (read.kind === "newer-version") return unavailable("newer-version")
    if (!same(deps.checkpoint(), records[interimConversionKey])) return unavailable("stale")
    let checkpoint: RecoveryCheckpoint
    if (read.kind === "agreement") {
      if (read.checkpoint.agreement.kind !== "confirmed") return unavailable("pending-agreement")
      if (retainedCheckpointDifference(read.checkpoint, retained)) return unavailable("stale")
      checkpoint = { ...read.checkpoint, agreement: { ...read.checkpoint.agreement, kind: "confirmed" } }
    } else if (read.kind === "installation") {
      if (read.checkpoint.installation.kind !== "installed") return unavailable("pending-installation")
      if (retainedInstallationDifference({ checkpoint: read.checkpoint, current: retained, history })) return unavailable("stale")
      checkpoint = { ...read.checkpoint, installation: { ...read.checkpoint.installation, kind: "installed" } }
    } else if (read.kind === "recovery") {
      if (retainedRecoveryDifference({ checkpoint: read.checkpoint, current: retained, history })) return unavailable("stale")
      checkpoint = read.checkpoint
    } else if (read.kind === "authority") {
      if (read.checkpoint.handoff.kind !== "canonical" || !coversArchivedSource(records, read.checkpoint)) return unavailable("retention")
      const original = archiveRetained(read.checkpoint.archive)
      if (!same(original.historicalAuthorization, retained.historicalAuthorization) || !same(original.priorCredentialPresence, retained.priorCredentialPresence)) return unavailable("stale")
      if (read.checkpoint.pending.kind !== "none") {
        const effect = read.checkpoint.pending.effect,
          key = effectKey(effect.key)
        if (
          (effect.kind === "filter-replacement" && !same(records[documentKey({ kind: "setup", acct: key.acct })], effect.parent)) ||
          !(same(records[documentKey(key)], effect.before) || same(records[documentKey(key)], effect.after)) ||
          !(same(history, effect.history.before) || same(history, effect.history.after))
        )
          return unavailable("stale")
      }
      checkpoint = read.checkpoint
    } else return unavailable("retention")
    if (records.schema !== STORAGE_SCHEMA_VERSION || !object(records.device)) return unavailable("consent")
    const device = decodeDevice(records.device)
    if (device.consent?.v !== CONSENT_VERSION || device.upgradeNote?.state === "pending") return unavailable("consent")
    let scope: RecoveryScope = { kind: "this-browser" }
    if (history.kind === "present") {
      const state = decodeSyncState(history.raw)
      if (device.syncOn ? state.joined === null || !["ok", "full", "update-needed"].includes(state.status) : state.status !== "off") return unavailable("sync-writer-required")
      if (device.syncOn && state.joined !== null) scope = { kind: "syncing-browsers", joined: state.joined }
    } else if (device.syncOn) return unavailable("sync-writer-required")
    return { kind: "observation", records, retained, checkpoint, history, scope }
  }
  async function stable(): Promise<Observation | RecoveryUnavailable> {
    const first = await observe(),
      at = revision()
    if (first.kind !== "observation") return first
    const second = await observe()
    return second.kind !== "observation" ? second : at !== revision() || !same(first, second) ? unavailable("stale") : second
  }
  async function authorizeOwner(): Promise<Authorized | RecoveryUnavailable> {
    const current = await readAuthority(),
      stopped = blocked()
    if (stopped) return stopped
    return current.kind === "ready" ? { kind: "authorized", authority: current.authority, revision: revision() } : unavailable("authority")
  }
  async function freshOwner(observed: Observation, origin: UiOrigin, expectedAuthority?: ClaimAuthority): Promise<Authorized | RecoveryUnavailable | RecoveryRefusal> {
    const invalid = originRefusal(origin)
    if (invalid) return invalid
    const at = revision(),
      auth = await authorizeOwner()
    if (auth.kind !== "authorized") return auth
    const current = await stable()
    if (current.kind !== "observation" || at !== revision() || !same(current, observed)) return unavailable("stale")
    const final = await authorizeOwner()
    if (final.kind !== "authorized") return final
    if (!same(final.authority, auth.authority) || (expectedAuthority && !same(expectedAuthority, auth.authority)) || auth.revision !== revision()) return unavailable("authority")
    return auth
  }
  async function fresh(
    observed: Observation,
    origin: UiOrigin,
    acct: AccountKey,
    playlist: PlaylistId,
    expectedAuthority?: ClaimAuthority,
    plural = false
  ): Promise<Authorized | RecoveryUnavailable | RecoveryRefusal> {
    const invalid = originRefusal(origin)
    if (invalid) return invalid
    const at = revision(),
      auth = await authorize(acct, playlist, plural)
    if (auth.kind !== "authorized") return auth
    const current = await stable()
    if (current.kind !== "observation" || at !== revision() || !same(current, observed)) return unavailable("stale")
    const final = await accountAuthority(acct, plural),
      afterAuthority = blocked()
    if (afterAuthority) return afterAuthority
    if (final.kind !== "ready" || !same(final.authority, auth.authority) || (expectedAuthority && !same(expectedAuthority, auth.authority)) || auth.revision !== revision())
      return unavailable("authority")
    return auth
  }
  async function admission(current: Observation, key: RecoveryFilterKey | RecoverySetupKey, candidate: JsonObject, pending?: Snapshot<RecoveryDocumentEffect>) {
    if (current.scope.kind === "this-browser") return { kind: "admitted" as const, admission: { kind: "off" } as const, repairs: [] }
    const logical = { ...current.records }
    if (pending) {
      logical[documentKey(key)] = json(pending.before)
      if (pending.history.before.kind === "present") logical.sync = json(pending.history.before.raw)
      else delete logical.sync
    }
    const raw = await deps.sync.get()
    if (!object(raw)) return unavailable("sync-writer-required")
    const remote = detachAgreement(raw)
    const plan = planSyncWrite({ local: logical, sync: remote, intent: { kind: "changed-batch", documents: [{ key, document: candidate }] } })
    if (plan.kind === "refused") return plan
    if (plan.kind !== "planned") return unavailable("sync-writer-required")
    if (pending) {
      if (pending.admission.kind !== "synced" || !same(pending.scope, current.scope)) return unavailable("admission-debt")
      const effective = deriveHistory(pending.history.before, true, plan.repairs)
      if (!same(effective, pending.history.after)) return unavailable("admission-debt")
      for (const repair of pending.admission.requiredRepairs) {
        const repairKey = parseDocumentKey(repair.name)
        if (!repairKey) return unavailable("admission-debt")
        const observed = readSyncDocument({ key: repairKey, items: Object.entries(remote).map(([key, value]) => ({ key, value })) })
        if ((observed.kind !== "value" && observed.kind !== "deleted") || !same(observed.json, repair.document) || observed.json.gen !== repair.gen) return unavailable("admission-debt")
      }
    }
    return { kind: "admitted" as const, admission: { kind: "synced", joined: current.scope.joined, requiredRepairs: plan.repairs } as const, repairs: plan.repairs }
  }
  async function set(
    stage: RecoveryStage,
    baseline: Observation,
    items: JsonObject,
    origin: UiOrigin,
    auth: ClaimAuthority,
    proof: MutationProof
  ): Promise<RecoveryWrite | Exclude<RecoveryTransactionResult, { kind: "committed" }>> {
    try {
      const preflight = proof.kind !== "discard" ? await fresh(baseline, origin, auth.acct, proof.playlist, auth, proof.kind === "playlist") : await freshOwner(baseline, origin, auth)
      if (preflight.kind !== "authorized") return preflight
    } catch (error) {
      return { kind: "failed", stage: "before-set", error }
    }
    const authorityAt = authorityRevision
    let write: RecoveryWrite = { kind: "resolved" }
    try {
      await deps.local.set(detachAgreement(items))
    } catch (error) {
      write = { kind: "rejected", error }
    }
    const unconfirmed = (cause: Extract<RecoveryTransactionResult, { kind: "unconfirmed" }>["cause"]): Extract<RecoveryTransactionResult, { kind: "unconfirmed" }> => {
      deps.barrier()
      return { kind: "unconfirmed", stage, write, cause }
    }
    try {
      const raw = await deps.local.get(null)
      if (!object(raw) || host.kind !== "fixture" || !deps.startup) return unconfirmed({ kind: "readback" })
      const observed = detachAgreement(raw),
        explicitRaw = await host.snapshot.read()
      if (!isJsonValue(explicitRaw)) return unconfirmed({ kind: "readback" })
      const explicit = detachAgreement(explicitRaw),
        retainedRaw = await deps.startup.readInterimSnapshot()
      if (!isJsonValue(retainedRaw)) return unconfirmed({ kind: "readback" })
      const retained = detachAgreement(retainedRaw)
      if (deps.blocked()?.reason === "disposed") return unconfirmed({ kind: "stopped" })
      if (deps.blocked()) return unconfirmed({ kind: "authority" })
      const selected = (keep: (key: string) => boolean) => Object.fromEntries(Object.entries(observed).filter(([key]) => keep(key)))
      const checkpoint = Object.hasOwn(observed, interimConversionKey) ? { kind: "present", value: observed[interimConversionKey] } : { kind: "absent" }
      const original = recoveryRetained(baseline.checkpoint)
      if (
        !same(explicit, { retained, history: recoveryHistory(observed) }) ||
        !same(retained.source, selected(isInterimSourceKey)) ||
        !same(retained.canonical, selected(isInterimCanonicalKey)) ||
        !same(retained.checkpoint, checkpoint) ||
        !same(retained.historicalAuthorization, original.historicalAuthorization) ||
        !same(retained.priorCredentialPresence, original.priorCredentialPresence)
      )
        return unconfirmed({ kind: "readback" })
      const granted = proof.kind !== "discard" ? await authorize(auth.acct, proof.playlist, proof.kind === "playlist") : await authorizeOwner()
      if (granted.kind !== "authorized" || !same(granted.authority, auth) || authorityAt !== authorityRevision) return unconfirmed({ kind: "authority" })
      const final = await deps.local.get(null),
        finalAuthority = await accountAuthority(auth.acct, proof.kind === "playlist")
      if (!same(final, observed)) return unconfirmed({ kind: "readback" })
      if (finalAuthority.kind !== "ready" || !same(finalAuthority.authority, auth) || authorityAt !== authorityRevision) return unconfirmed({ kind: "authority" })
      if (deps.blocked()) return unconfirmed({ kind: deps.blocked()?.reason === "disposed" ? "stopped" : "authority" })
      if (same(observed, { ...baseline.records, ...items })) {
        const read = readRetainedCheckpoint(observed[interimConversionKey])
        if (read.kind !== "recovery" && read.kind !== "authority") return unconfirmed({ kind: "readback" })
        deps.save(read.checkpoint)
        return write
      }
      if (write.kind === "rejected" && same(observed, baseline.records)) return { kind: "failed", stage, write }
      return unconfirmed({ kind: "readback" })
    } catch (error) {
      return unconfirmed({ kind: "read-failed", error })
    }
  }
  async function finish(
    current: Observation,
    origin: UiOrigin,
    auth: ClaimAuthority,
    captureId: string,
    mutations: { stage: RecoveryStage; write: RecoveryWrite }[]
  ): Promise<RecoveryTransactionResult> {
    const playlistOperation = (current.checkpoint.v === 4 || current.checkpoint.v === 5) && current.checkpoint.pending.kind === "playlist-restore"
    const interrupted = (result: Exclude<RecoveryTransactionResult, { kind: "committed" }>): Exclude<RecoveryTransactionResult, { kind: "committed" }> => {
      const attempted = mutations.at(-1)
      if (!playlistOperation || !attempted || result.kind === "unconfirmed" || (result.kind === "failed" && result.stage !== "before-set")) return result
      deps.barrier()
      return { kind: "unconfirmed", ...attempted, cause: result.kind === "failed" ? { kind: "read-failed", error: result.error } : { kind: "authority" } }
    }
    try {
      if (current.checkpoint.v !== 4 && current.checkpoint.v !== 5) return unavailable("pending-recovery")
      const checkpoint = current.checkpoint,
        pending = checkpoint.pending
      if (pending.kind === "none") return unavailable("pending-recovery")
      const effect = pending.effect,
        key = effectKey(effect.key),
        name = documentKey(key)
      const row = effect.kind === "playlist-restore" ? selectedPlaylist(recoveryRetained(checkpoint), json(current.retained.canonical), effect.item) : undefined
      const proof: OwnershipProof =
        key.kind === "filter"
          ? { kind: "filter", playlist: key.playlist }
          : row
            ? { kind: "playlist", playlist: row.facts.playlist }
            : (() => {
                throw new TypeError("Missing accepted playlist occurrence")
              })()
      const admitted = await admission(current, key, json(effect.after), effect)
      if (admitted.kind !== "admitted") return interrupted(admitted)
      if (!same(current.records[name], effect.after) || !same(current.history, effect.history.after)) {
        const items: JsonObject = { [name]: json(effect.after) }
        if (effect.history.after.kind === "present") items.sync = json(effect.history.after.raw)
        const write = await set("documents", current, items, origin, auth, proof)
        if (write.kind !== "resolved" && write.kind !== "rejected") return interrupted(write)
        mutations.push({ stage: "documents", write })
        const next = await stable()
        if (next.kind !== "observation") {
          deps.barrier()
          return { kind: "unconfirmed", stage: "documents", write, cause: { kind: "readback" } }
        }
        current = next
      }
      const lastAdmission = await admission(current, key, json(effect.after), effect)
      if (lastAdmission.kind !== "admitted") return interrupted(lastAdmission)
      const previous = json(current.records[interimConversionKey])
      const completed: unknown = {
        ...previous,
        resolutions: [...(previous.resolutions as JsonObject[]), { kind: effect.kind === "playlist-restore" ? "playlist-restored" : "filter-replaced", effect: json(effect) }],
        pending: { kind: "none" }
      }
      if (!object(completed) || (checkpoint.v === 5 ? readCanonicalAuthorityRecord(completed).kind !== "authority" : readRetainedRecovery(completed).kind !== "recovery"))
        return unavailable("retention")
      const write = await set("record", current, { [interimConversionKey]: completed }, origin, auth, proof)
      if (write.kind !== "resolved" && write.kind !== "rejected") return interrupted(write)
      mutations.push({ stage: "record", write })
      return { kind: "committed", item: { captureId, ...detachAgreement(effect.item) }, activation: checkpoint.v === 5 ? "canonical" : "held", mutations }
    } catch (error) {
      return interrupted({ kind: "failed", stage: "before-set", error })
    }
  }
  async function ownersFor(playlist: PlaylistId): Promise<readonly ClaimAuthority[] | RecoveryUnavailable> {
    const accounts = await readAccounts()
    if (!Array.isArray(accounts)) return unavailable("authority")
    const at = revision(),
      owners: ClaimAuthority[] = []
    for (const account of accounts) {
      const checked = await authorize(account.acct, playlist, true)
      if (checked.kind === "authorized") owners.push(checked.authority)
      else if (checked.reason !== "ownership") return checked
      if (at !== revision()) return unavailable("stale")
    }
    const after = await readAccounts()
    return at !== revision() || !same(accounts, after) ? unavailable("stale") : owners
  }
  function consumeChoice(token: PlaylistDestinationChoice): Choice | undefined {
    const choice = choices.get(token)
    choices.delete(token)
    return choice
  }
  return {
    async read(): Promise<RecoveryRead> {
      try {
        const current = await stable()
        if (current.kind !== "observation") return current
        const captureId = `recovery-capture-${++serial}`
        if ((current.checkpoint.v === 4 || current.checkpoint.v === 5) && current.checkpoint.pending.kind !== "none")
          return {
            kind: "pending",
            item: { captureId, ...detachAgreement(current.checkpoint.pending.effect.item) },
            action: current.checkpoint.pending.kind === "playlist-restore" ? "resume-accepted-playlist-restore" : "resume-accepted-filter-replacement",
            activation: current.checkpoint.v === 5 ? "canonical" : "held"
          }
        const canonical = current.retained.canonical
        if (!object(canonical)) return unavailable("inventory")
        const initial = observation(recoveryRetained(current.checkpoint), canonical, captureId),
          read = openInterimRecoveryReview(initial).read(initial)
        if (read.kind !== "review") return unavailable("retention")
        const capture: RecoveryCapture = Object.freeze({ kind: "interim-recovery-capture" })
        captures.set(capture, { observation: current, revision: revision(), captureId })
        // The frozen copy keeps every branded value that Snapshot typing erases.
        const resolved = resolvedItems(current.checkpoint).map(item => ({ captureId, ...detachAgreement(item) }))
        const discarded = resolutions(current.checkpoint)
          .filter(resolution => resolution.kind === "discarded")
          .map(resolution => ({ captureId, ...resolutionItem(resolution) }))
        const hidden = current.checkpoint.v === 5 ? resolved : discarded
        const view = {
          ...read.view,
          items: read.view.items.filter(item => !hidden.some(done => same({ sourceKey: done.sourceKey, path: done.path }, { sourceKey: item.id.sourceKey, path: item.id.path })))
        }
        return { kind: "review", capture, view: freezeAgreement(view) as unknown as RecoveryReviewView, activation: current.checkpoint.v === 5 ? "canonical" : "held", resolved, discarded }
      } catch {
        return unavailable("stale")
      }
    },
    async discard(origin: UiOrigin, input: { readonly capture: RecoveryCapture; readonly item: RecoveryItemId }): Promise<RecoveryTransactionResult> {
      const invalid = originRefusal(origin)
      if (invalid) return invalid
      try {
        const captured = captures.get(input.capture)
        if (!captured || input.item.captureId !== captured.captureId) return unavailable("stale")
        const item = detachAgreement(input.item),
          locator = { sourceKey: item.sourceKey, path: item.path }
        const current = await stable()
        if (current.kind !== "observation") return current
        if (captured.revision !== revision() || !same(current, captured.observation)) return unavailable("stale")
        if ((current.checkpoint.v === 4 || current.checkpoint.v === 5) && current.checkpoint.pending.kind !== "none") return unavailable("pending-recovery")
        if (resolvedItems(current.checkpoint).some(done => same(done, locator))) return unavailable("already-present")
        if (!selectedOccurrence(recoveryRetained(current.checkpoint), json(current.retained.canonical), locator)) return unavailable("unsupported-item")
        const auth = await freshOwner(current, origin)
        if (auth.kind !== "authorized") return auth
        if (captured.revision !== revision()) return unavailable("stale")
        const previous = json(current.records[interimConversionKey]),
          receipt: RecoveryDiscardResolution = { kind: "discarded", item: locator }
        const completed: unknown =
          current.checkpoint.v === 4 || current.checkpoint.v === 5
            ? { ...previous, resolutions: [...(previous.resolutions as JsonObject[]), receipt] }
            : { v: 4, kind: "retained-interim", basis: { checkpoint: previous, history: current.history }, resolutions: [receipt], pending: { kind: "none" } }
        const checked = readRetainedCheckpoint(completed)
        if (!object(completed) || (checked.kind !== "recovery" && checked.kind !== "authority")) return unavailable("retention")
        captures.delete(input.capture)
        return set("record", current, { [interimConversionKey]: completed }, origin, auth.authority, { kind: "discard" }).then((write): RecoveryTransactionResult => {
          if (write.kind !== "resolved" && write.kind !== "rejected") return write
          return { kind: "committed", item, activation: current.checkpoint.v === 5 ? "canonical" : "held", mutations: [{ stage: "record", write }] }
        })
      } catch (error) {
        return { kind: "failed", stage: "before-set", error }
      }
    },
    async preparePlaylist(origin: UiOrigin, input: { readonly capture: RecoveryCapture; readonly item: RecoveryItemId }): Promise<PlaylistRestorePreparation> {
      try {
        const invalid = originRefusal(origin)
        if (invalid) return invalid
        const captured = captures.get(input.capture)
        if (!captured || captured.captureId !== input.item.captureId) return unavailable("stale")
        const current = await stable()
        if (current.kind !== "observation") return current
        if (captured.revision !== revision() || !same(current, captured.observation)) return unavailable("stale")
        if ((current.checkpoint.v === 4 || current.checkpoint.v === 5) && current.checkpoint.pending.kind !== "none") return unavailable("pending-recovery")
        const item = detachAgreement(input.item),
          locator = { sourceKey: item.sourceKey, path: item.path }
        if (resolvedItems(current.checkpoint).some(done => same(done, locator))) return unavailable("already-present")
        const original = recoveryRetained(current.checkpoint),
          row = selectedPlaylist(original, json(current.retained.canonical), locator)
        if (!row) return unavailable("unsupported-item")
        const owners = await ownersFor(row.facts.playlist)
        if (!Array.isArray(owners)) return unavailable("authority")
        const after = await stable()
        if (after.kind !== "observation" || captured.revision !== revision() || !same(current, after)) return unavailable("stale")
        const destinations = owners.map(owner => {
          const destination = restoreDestination(original, json(current.retained.canonical), locator, owner.acct)
          return { acct: owner.acct, status: destination.kind === "restore" ? ("available" as const) : destination.status }
        })
        const choice: PlaylistDestinationChoice = Object.freeze({ kind: "interim-playlist-destination-choice" })
        choices.set(choice, { ...captured, origin: detachAgreement(origin), item, owners })
        return Object.freeze({
          kind: "destination-required",
          choice,
          item: freezeAgreement(item),
          entry: Object.freeze({ pl: row.facts.playlist, takes: "videos" }),
          owners: freezeAgreement(destinations),
          scope: freezeAgreement(current.scope)
        })
      } catch (error) {
        return { kind: "failed", stage: "prepare", error }
      }
    },
    consumeChoice,
    cancelPlaylist(token: PlaylistDestinationChoice): void {
      consumeChoice(token)
    },
    async restorePlaylist(origin: UiOrigin, captured: Choice | undefined, acct: AccountKey): Promise<RecoveryTransactionResult> {
      let attempted: { stage: RecoveryStage; write: RecoveryWrite } | undefined
      try {
        const invalid = originRefusal(origin)
        if (invalid) return invalid
        if (!captured || !same(captured.origin, origin)) return unavailable("stale")
        const current = await stable()
        if (current.kind !== "observation") return current
        if (captured.revision !== revision() || !same(current, captured.observation)) return unavailable("stale")
        const item = { sourceKey: captured.item.sourceKey, path: captured.item.path }
        const selected = restoreDestination(recoveryRetained(current.checkpoint), json(current.retained.canonical), item, acct)
        if (selected.kind !== "restore") return unavailable(selected.status === "already-present" ? "already-present" : "destination")
        const owners = await ownersFor(selected.playlist)
        if (!Array.isArray(owners) || !same(captured.owners, owners) || captured.revision !== revision()) return unavailable("authority")
        const chosen = owners.find(owner => owner.acct === acct)
        if (!chosen) return unavailable("ownership")
        const auth = await fresh(current, origin, acct, selected.playlist, chosen, true)
        if (auth.kind !== "authorized") return auth
        const at = deps.now(),
          gen = deps.generation(),
          device = decodeDevice(current.records.device)
        if (!Number.isSafeInteger(at) || at < 0 || typeof gen !== "string" || !gen.trim() || Object.values(current.records).some(value => object(value) && value.gen === gen))
          return { kind: "refused", reason: "invalid" }
        const after: JsonObject = { ...selected.before, v: DOCUMENT_VERSION, gen, at, by: device.id, data: selected.body }
        const admitted = await admission(current, selected.key, after)
        if (admitted.kind !== "admitted") return admitted
        const history = deriveHistory(current.history, device.syncOn, admitted.repairs)
        if (!history) return unavailable("sync-writer-required")
        const effect: PlaylistRestoreEffect = {
          kind: "playlist-restore",
          item,
          key: selected.key,
          before: selected.before,
          after,
          history: { before: current.history, after: history },
          scope: current.scope,
          admission: admitted.admission
        }
        const previous = json(current.records[interimConversionKey]),
          pending = documentPending(effect)
        const accepted: unknown =
          current.checkpoint.v === 4 || current.checkpoint.v === 5
            ? { ...previous, pending }
            : { v: 4, kind: "retained-interim", basis: { checkpoint: previous, history: current.history }, resolutions: [], pending }
        const checked = readRetainedCheckpoint(accepted)
        if (!object(accepted) || (checked.kind !== "recovery" && checked.kind !== "authority")) return unavailable("retention")
        if (captured.revision !== revision()) return unavailable("stale")
        const write = await set("accept", current, { [interimConversionKey]: accepted }, origin, auth.authority, { kind: "playlist", playlist: selected.playlist })
        if (write.kind !== "resolved" && write.kind !== "rejected") return write
        attempted = { stage: "accept", write }
        const next = await stable()
        if (next.kind !== "observation") {
          deps.barrier()
          return { kind: "unconfirmed", stage: "accept", write, cause: { kind: "readback" } }
        }
        return await finish(next, origin, auth.authority, captured.captureId, [attempted])
      } catch (error) {
        if (attempted) {
          deps.barrier()
          return { kind: "unconfirmed", ...attempted, cause: { kind: "read-failed", error } }
        }
        return { kind: "failed", stage: "before-set", error }
      }
    },
    async prepare(origin: UiOrigin, input: { readonly capture: RecoveryCapture; readonly item: RecoveryItemId }): Promise<RecoveryPreparation> {
      try {
        const invalid = originRefusal(origin)
        if (invalid) return invalid
        const captured = captures.get(input.capture)
        if (!captured || input.item.captureId !== captured.captureId) return unavailable("stale")
        const current = await stable()
        if (current.kind !== "observation") return current
        if (captured.revision !== revision() || !same(current, captured.observation)) return unavailable("stale")
        if ((current.checkpoint.v === 4 || current.checkpoint.v === 5) && current.checkpoint.pending.kind !== "none") return unavailable("pending-recovery")
        const item = detachAgreement(input.item),
          locator = { sourceKey: item.sourceKey, path: item.path }
        if (!object(current.retained.canonical)) return unavailable("inventory")
        const original = recoveryRetained(current.checkpoint),
          row = selectedFilter(original, current.retained.canonical, locator)
        if (!row) return unavailable("unsupported-item")
        const auth = await fresh(current, origin, row.destination.account, row.facts.playlist)
        if (auth.kind !== "authorized") return auth
        if (captured.revision !== revision()) return unavailable("stale")
        if (resolvedItems(current.checkpoint).some(x => same(x, locator))) return unavailable("already-present")
        const selected = replacement(original, current.retained.canonical, locator)
        if (selected.kind !== "replacement") return selected
        const confirmation: FilterReplacementConfirmation = Object.freeze({ kind: "interim-filter-replacement-confirmation" })
        confirmations.set(confirmation, { ...captured, origin: detachAgreement(origin), item, authority: auth.authority })
        return Object.freeze({
          kind: "confirmation-required",
          confirmation,
          item: freezeAgreement(item),
          acct: selected.key.acct,
          playlist: selected.key.playlist,
          current: freezeAgreement(selected.current),
          retained: freezeAgreement(selected.retained),
          scope: freezeAgreement(current.scope)
        })
      } catch (error) {
        return { kind: "failed", stage: "prepare", error }
      }
    },
    cancel(origin: UiOrigin, token: FilterReplacementConfirmation): void {
      const captured = confirmations.get(token)
      if (captured && agreementOrigin(origin) && same(origin, captured.origin)) confirmations.delete(token)
    },
    async replace(origin: UiOrigin, token: FilterReplacementConfirmation): Promise<RecoveryTransactionResult> {
      const invalid = originRefusal(origin)
      if (invalid) return invalid
      const captured = confirmations.get(token)
      if (!captured || !same(origin, captured.origin)) return unavailable("stale")
      confirmations.delete(token)
      try {
        const current = await stable()
        if (current.kind !== "observation") return current
        if (captured.revision !== revision() || !same(current, captured.observation)) return unavailable("stale")
        const item = { sourceKey: captured.item.sourceKey, path: captured.item.path }
        if (!object(current.retained.canonical)) return unavailable("inventory")
        const selected = replacement(recoveryRetained(current.checkpoint), current.retained.canonical, item)
        if (selected.kind !== "replacement") return selected
        const auth = await fresh(current, origin, selected.key.acct, selected.key.playlist, captured.authority)
        if (auth.kind !== "authorized") return auth
        const at = deps.now(),
          gen = deps.generation(),
          device = decodeDevice(current.records.device)
        if (!Number.isSafeInteger(at) || at < 0 || typeof gen !== "string" || !gen.trim() || Object.values(current.records).some(value => object(value) && value.gen === gen))
          return { kind: "refused", reason: "invalid" }
        const after: JsonObject = { ...selected.before, v: DOCUMENT_VERSION, gen, at, by: device.id, data: selected.body }
        const admitted = await admission(current, selected.key, after)
        if (admitted.kind !== "admitted") return admitted
        let effective = current.history
        if (effective.kind === "present") effective = { kind: "present", raw: deps.repairHistory(effective.raw, admitted.repairs) ?? effective.raw }
        const patch = prepareFirstEditHistory({ history: effective, syncOn: device.syncOn })
        if (patch.kind === "unavailable") return unavailable("sync-writer-required")
        const history = patch.kind === "set" ? ({ kind: "present", raw: patch.sync } as const) : effective
        const effect: FilterReplacementEffect = {
          kind: "filter-replacement",
          item,
          key: selected.key,
          parent: selected.parent,
          before: selected.before,
          after,
          history: { before: current.history, after: history },
          scope: current.scope,
          admission: admitted.admission
        }
        const previous = current.checkpoint,
          previousRecord = json(current.records[interimConversionKey])
        const accepted: unknown =
          previous.v === 4 || previous.v === 5
            ? { ...previousRecord, pending: { kind: "filter-replacement", effect } }
            : { v: 4, kind: "retained-interim", basis: { checkpoint: previousRecord, history: current.history }, resolutions: [], pending: { kind: "filter-replacement", effect } }
        const checked = readRetainedCheckpoint(accepted)
        if ((checked.kind !== "recovery" && checked.kind !== "authority") || !object(accepted)) return unavailable("retention")
        if (captured.revision !== revision()) return unavailable("stale")
        const write = await set("accept", current, { [interimConversionKey]: accepted }, origin, auth.authority, { kind: "filter", playlist: selected.key.playlist })
        if (write.kind !== "resolved" && write.kind !== "rejected") return write
        const next = await stable()
        if (next.kind !== "observation") {
          deps.barrier()
          return { kind: "unconfirmed", stage: "accept", write, cause: { kind: "readback" } }
        }
        return await finish(next, origin, auth.authority, captured.captureId, [{ stage: "accept", write }])
      } catch (error) {
        return { kind: "failed", stage: "before-set", error }
      }
    },
    async resume(origin: UiOrigin, expectedKind: "filter-replacement" | "playlist-restore" = "filter-replacement"): Promise<RecoveryTransactionResult> {
      const invalid = originRefusal(origin)
      if (invalid) return invalid
      try {
        const current = await stable()
        if (current.kind !== "observation") return current
        if ((current.checkpoint.v !== 4 && current.checkpoint.v !== 5) || current.checkpoint.pending.kind === "none" || current.checkpoint.pending.kind !== expectedKind)
          return unavailable("pending-recovery")
        const effect = current.checkpoint.pending.effect,
          key = effectKey(effect.key)
        const row = effect.kind === "playlist-restore" ? selectedPlaylist(recoveryRetained(current.checkpoint), json(current.retained.canonical), effect.item) : undefined
        const playlist = key.kind === "filter" ? key.playlist : row?.facts.playlist
        if (!playlist) return unavailable("unsupported-item")
        const auth = await fresh(current, origin, key.acct, playlist, undefined, effect.kind === "playlist-restore")
        if (auth.kind !== "authorized") return auth
        return await finish(current, origin, auth.authority, `recovery-capture-${++serial}`, [])
      } catch (error) {
        return { kind: "failed", stage: "before-set", error }
      }
    }
  }
}
