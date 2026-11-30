import { createKeySettingsExecution } from "./key-settings-execution"
import { createSettingsImportExecution, type SettingsImportResult } from "./settings-import-execution"
import { createOwnerAccess } from "./owner-access"
import { CONSENT_VERSION, STORAGE_SCHEMA_VERSION, DecodeError, decodeDevice, decodeSyncState, type AccountKey, type PlaylistId } from "../../shared/model"
import { cacheDeviceAuthority } from "./playlist-cache"
import { readConsentDevice, sameConsentValue } from "./consent-withdrawal"
import { pendingSyncJoinKey, readSyncJoinCheckpoint } from "./sync-join-persistence"
import type { SyncJoinHost } from "./sync-join-execution"
import { detachAgreement, type AgreementResult, type AgreementReview } from "./consent-agreement"
import { readFirstEditProvenance } from "./first-edit-provenance"
import { isJsonValue, type JsonObject, type JsonValue } from "../../shared/contracts/json"
import { sameSyncJson, type SyncDocumentRecord } from "./sync-write-admission"
import type { Snapshot } from "../../shared/model/settings-view"
import type { AutoAddChoiceChange, AutoAddLifetime } from "../../shared/contracts/auto-add-choice"
import type { SetupEvent } from "./setup-edit"
import { sessionAccountCurrent, type SessionRevision } from "./session-memory"
import type { AccountRemovalHost, AccountRemovalDependencies, RemovalResult } from "./account-removal-execution"
import { classifyRetainedAuthority, coversArchivedSource, isRetainedMarkerKey, type CanonicalOwnerCapability, type RetainedControllerCapability } from "./interim-canonical-authority"
import { interimConversionKey, isInterimCanonicalKey, type InterimPersistenceSnapshot, type StoreStartupHost } from "./interim-persistence"
import { pendingAccountRemovalKey } from "./account-removal-record"
import { archiveRetained, type RetainedCanonicalAuthorityV5 } from "./interim-recovery-record"
import { readRetainedCheckpoint } from "./interim-checkpoint"
import type { InterimRetentionResult } from "./interim-retention"
import { classifyConsentWork } from "./consent-work"
import type { SyncStorage, LocalWriteStorage, UiOrigin, SettingsEvent, ConfirmedViewChange, LocalFilterWriteResult, LocalFilterWriterDependencies, LocalFilterWriter } from "./local-filter-writer"
import type { createOwnerRemoval } from "./owner-removal"
import type { createOwnerSettings } from "./owner-settings"
import type { createOwnerConsent } from "./owner-consent"
import type { createOwnerFlush } from "./owner-flush"
import type { createOwnerReceive } from "./owner-receive"
import type { createOwnerFilters } from "./owner-filters"
import type { createOwnerAccounts } from "./owner-accounts"
import type { createOwnerSetup } from "./owner-setup"
import type { createOwnerAgreement } from "./owner-agreement"
import type { createOwnerInstallation } from "./owner-installation"
import type { createOwnerJoin } from "./owner-join"
import type { createOwnerAuthority } from "./owner-authority"
import type { createOwnerRecovery } from "./owner-recovery"

export function isJsonObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value) && isJsonValue(value)
}

export function hasInterimMarkers(records: Readonly<Record<string, unknown>>): boolean {
  return classifyRetainedAuthority(records).kind === "held"
}

export function authority(records: Readonly<Record<string, unknown>>) {
  const unavailable = (reason: Extract<LocalFilterWriteResult, { kind: "unavailable" }>["reason"]) => ({ kind: "unavailable", reason }) as const
  if (
    records === null ||
    typeof records !== "object" ||
    Array.isArray(records) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(records)) ||
    Reflect.ownKeys(records).some(key => {
      const descriptor = Object.getOwnPropertyDescriptor(records, key)
      return typeof key !== "string" || !descriptor || !("value" in descriptor) || !descriptor.enumerable
    })
  )
    return unavailable("startup")
  const schema = records.schema
  if (typeof schema === "number" && Number.isSafeInteger(schema) && schema > STORAGE_SCHEMA_VERSION) return unavailable("newer-layout")
  if (!Object.hasOwn(records, "schema") || !Object.hasOwn(records, "device") || schema !== STORAGE_SCHEMA_VERSION || !isJsonObject(records.device) || Object.keys(Object.prototype).length > 0)
    return unavailable("startup")
  const rawDevice = records.device
  if (!["id", "consent", "syncOn"].every(key => Object.hasOwn(rawDevice, key))) return unavailable("startup")
  try {
    const device = decodeDevice(rawDevice)
    if (device.consent?.v !== CONSENT_VERSION || device.upgradeNote?.state === "pending") return unavailable("startup")
    let history: { raw: JsonObject; editedSinceOff: boolean; joined: string | null } | undefined
    if (Object.hasOwn(records, "sync")) {
      if (!isJsonObject(records.sync) || readFirstEditProvenance({ kind: "present", raw: records.sync }).kind === "invalid") return unavailable("sync-writer-required")
      let decoded
      try {
        decoded = decodeSyncState(records.sync)
      } catch (error) {
        if (error instanceof DecodeError) return unavailable("sync-writer-required")
        throw error
      }
      if (device.syncOn ? decoded.joined === null || !["ok", "full", "update-needed"].includes(decoded.status) : decoded.status !== "off") return unavailable("sync-writer-required")
      history = { raw: records.sync, editedSinceOff: decoded.editedSinceOff, joined: decoded.joined }
    }
    if (device.syncOn && !history) return unavailable("sync-writer-required")
    return { kind: "ready", device, rawDevice, history } as const
  } catch (error) {
    if (error instanceof DecodeError) return unavailable("startup")
    throw error
  }
}

export function repairedHistory(raw: JsonObject, repairs: readonly SyncDocumentRecord[]): JsonObject | undefined {
  const state = decodeSyncState(raw)
  const pending = repairs.filter(record => state.pushed[record.name] !== record.gen)
  if (pending.length === 0) return
  if (!isJsonObject(raw.pushed)) throw new TypeError("Missing raw pushed history")
  const pushed = { ...raw.pushed }
  for (const record of pending) Object.defineProperty(pushed, record.name, { value: record.gen, enumerable: true, writable: true, configurable: true })
  const next: JsonObject = { ...raw, pushed }
  // An acknowledged document no longer waits for room (SYNC-16).
  if (isJsonObject(raw.deferred) && pending.some(record => Object.hasOwn(raw.deferred as JsonObject, record.name))) {
    const deferred = Object.fromEntries(Object.entries(raw.deferred).filter(([name]) => !pending.some(record => record.name === name)))
    if (Object.keys(deferred).length) next.deferred = deferred
    else delete next.deferred
  }
  if (!isJsonObject(next)) throw new TypeError("Writer produced a non-JSON history")
  decodeSyncState(next)
  return next
}

export function snapshot(raw: JsonObject): JsonObject {
  const copy: JsonObject = {}
  const pending: { source: JsonObject | JsonValue[]; target: JsonObject | JsonValue[] }[] = [{ source: raw, target: copy }]
  while (pending.length > 0) {
    const entry = pending.pop()
    if (!entry) break
    for (const [name, value] of Object.entries(entry.source)) {
      const child: JsonValue = value !== null && typeof value === "object" ? (Array.isArray(value) ? [] : {}) : value
      Object.defineProperty(entry.target, name, { value: child, enumerable: true, writable: true, configurable: true })
      if (value !== null && typeof value === "object" && child !== null && typeof child === "object") {
        pending.push({ source: value, target: child })
      }
    }
  }
  return copy
}

export type SyncEvent = { readonly kind: "edit" | "start" | "sync" | "manual"; readonly mono: number; readonly wall: number; readonly epoch: number }
type CanonicalOwner = {
  readonly kind: "active"
  readonly capability: CanonicalOwnerCapability
  record: JsonValue
  checkpoint: Snapshot<RetainedCanonicalAuthorityV5>
  readonly keys: ReadonlySet<string>
}
type ReviewCapture = {
  readonly origin: JsonObject
  readonly records: JsonObject
  readonly revision: number
  readonly retained: InterimPersistenceSnapshot | undefined
  readonly context: "first-run" | "upgrade-note" | "existing"
  terminal?: { readonly revision: number; readonly action: JsonObject; readonly after: JsonObject; readonly result: Extract<AgreementResult, { kind: "committed" | "unchanged" }> }
  consumed: boolean
}
/** The owner's mutable facts that more than one command module reads or writes. */
type OwnerState = {
  keyExecution: ReturnType<typeof createKeySettingsExecution> | undefined
  agreementRevision: number
  joinRemoteRevision: number
  observedJoinRemote: JsonObject | undefined
  canonicalOwner: { readonly kind: "inactive" | "lost" } | CanonicalOwner
  retainedController: { readonly handoffId: string; readonly sourceEpoch: string; readonly capability: RetainedControllerCapability } | undefined
  agreementContext: "first-run" | "upgrade-note" | "existing"
  initialization: "pending" | "ok" | "newer-layout" | "failed" | "interim-held" | "pending-join" | "consent-held"
  interimResult: Exclude<InterimRetentionResult, { kind: "not-interim" | "newer-layout" }> | undefined
  claimConfirmation: "ready" | "unconfirmed"
  removalChecked: boolean
  // Recovery resets all authority. Ordinary removals revoke only their captured account.
  sessionRevision: number
  writerLifetime: { kind: "inactive" | "stopped" | "disposed" } | { kind: "active"; unsubscribe: () => void }
  syncTicket: { event: SyncEvent; cancel: () => void } | undefined
  quietUntil: number
  ownerEpoch: number
  observedGate: JsonValue | undefined
}

/** Each command module, reached when a command runs, after every module exists. */
export type OwnerCommands = {
  readonly removal: ReturnType<typeof createOwnerRemoval>
  readonly settings: ReturnType<typeof createOwnerSettings>
  readonly consent: ReturnType<typeof createOwnerConsent>
  readonly flush: ReturnType<typeof createOwnerFlush>
  readonly receive: ReturnType<typeof createOwnerReceive>
  readonly filters: ReturnType<typeof createOwnerFilters>
  readonly accounts: ReturnType<typeof createOwnerAccounts>
  readonly setup: ReturnType<typeof createOwnerSetup>
  readonly agreement: ReturnType<typeof createOwnerAgreement>
  readonly installation: ReturnType<typeof createOwnerInstallation>
  readonly join: ReturnType<typeof createOwnerJoin>
  readonly authority: ReturnType<typeof createOwnerAuthority>
  readonly recovery: ReturnType<typeof createOwnerRecovery>
}

export type Owner = ReturnType<typeof createOwnerCoordinator>

/**
 * The serialized owner: one lane runs every mutation, and the access state, the storage gates, the canonical
 * authority check, revocation and disposal all live here. Command modules reach these through `Owner`.
 */
export function createOwnerCoordinator(deps: LocalFilterWriterDependencies, startup: StoreStartupHost | undefined, ownerCommands: OwnerCommands) {
  const ownerState: OwnerState = {
    keyExecution: undefined,
    agreementRevision: 0,
    joinRemoteRevision: 0,
    observedJoinRemote: undefined,
    canonicalOwner: { kind: "inactive" },
    retainedController: undefined,
    agreementContext: "existing",
    initialization: startup ? "pending" : "ok",
    interimResult: undefined,
    claimConfirmation: "ready",
    removalChecked: false,
    sessionRevision: 0,
    writerLifetime: { kind: "inactive" },
    syncTicket: undefined,
    quietUntil: 0,
    ownerEpoch: 0,
    observedGate: undefined
  }
  const ownerAccess = createOwnerAccess()
  const rawStartup = startup
  let observedInterimSnapshot: InterimPersistenceSnapshot | undefined
  if (rawStartup)
    startup = {
      ...rawStartup,
      context: detachAgreement(rawStartup.context),
      async readInterimSnapshot() {
        const raw = await rawStartup.readInterimSnapshot()
        if (!isJsonValue(raw)) {
          ownerState.agreementRevision++
          return raw
        }
        const current = detachAgreement(raw)
        if (observedInterimSnapshot && !agreementSame(observedInterimSnapshot, current)) ownerState.agreementRevision++
        observedInterimSnapshot = detachAgreement(current)
        return current
      }
    }
  const observedAgreementValues = new Map<string, JsonValue>()
  let observedComplete = false
  let expectedAuthorityRecord: JsonValue | undefined
  const storage = deps.local
  // A released archive grants nothing by itself. Every read and write first proves the complete archived inventory and the live exclusive capability.
  async function canonicalCurrent(full: Readonly<Record<string, unknown>>): Promise<boolean> {
    const active = ownerState.canonicalOwner
    if (active.kind !== "active") return false
    let valid = isJsonObject(full) && coversArchivedSource(full, active.checkpoint)
    if (valid && !sameSyncJson(full[interimConversionKey] as JsonValue, active.record as JsonValue)) {
      const read = readRetainedCheckpoint(full[interimConversionKey])
      valid =
        expectedAuthorityRecord !== undefined &&
        agreementSame(full[interimConversionKey], expectedAuthorityRecord) &&
        read.kind === "authority" &&
        read.checkpoint.handoff.kind === "canonical" &&
        agreementSame(read.checkpoint.archive, active.checkpoint.archive) &&
        agreementSame(read.checkpoint.handoff, active.checkpoint.handoff) &&
        coversArchivedSource(full, read.checkpoint)
      if (valid && read.kind === "authority") {
        active.record = detachAgreement(full[interimConversionKey] as JsonValue)
        active.checkpoint = read.checkpoint
        expectedAuthorityRecord = undefined
      }
    }
    if (valid && startup) {
      const raw = await startup.readInterimSnapshot(),
        original = archiveRetained(active.checkpoint.archive)
      valid =
        isJsonValue(raw) &&
        agreementSame(raw.source, original.source) &&
        agreementSame(raw.canonical, Object.fromEntries(Object.entries(full).filter(([key]) => isInterimCanonicalKey(key)))) &&
        agreementSame(raw.checkpoint, { kind: "present", value: full[interimConversionKey] }) &&
        agreementSame(raw.historicalAuthorization, original.historicalAuthorization) &&
        agreementSame(raw.priorCredentialPresence, original.priorCredentialPresence)
    }
    if (valid && (await active.capability.assertCurrent()) === "current" && ownerState.canonicalOwner === active && agreementSame(full, await storage.get(null)) && !disposed()) return true
    loseCanonical()
    return false
  }
  function loseCanonical() {
    if (ownerState.canonicalOwner.kind === "active") ownerState.canonicalOwner = { kind: "lost" }
    agreementBarrier()
  }
  async function assertExternalAuthority() {
    ownerAccess.refuse()
    if (disposed() || ownerAccess.protocolHeld) throw new Error("Owner execution is stopped")
    if (ownerState.canonicalOwner.kind !== "inactive" && !(await canonicalCurrent(await storage.get(null)))) throw new Error("Canonical authority is not current")
    if (!ownerAccess.running("recovery") && ownerState.canonicalOwner.kind === "active" && ownerState.canonicalOwner.checkpoint.pending.kind !== "none")
      throw new Error("Recovery continuation is pending")
  }
  const sync: SyncStorage = {
    async get() {
      await assertExternalAuthority()
      if (disposed() || ownerAccess.protocolHeld) throw new Error("Owner execution is stopped")
      const result = await deps.sync.get()
      if (!disposed() && !ownerAccess.protocolHeld) await assertExternalAuthority()
      return result
    },
    async set(items) {
      await assertExternalAuthority()
      if (disposed() || ownerAccess.protocolHeld) throw new Error("Owner execution is stopped")
      return deps.sync.set(items)
    },
    subscribe: listener => {
      if (disposed() || ownerAccess.protocolHeld) return () => {}
      return deps.sync.subscribe(listener)
    }
  }
  const rawLocal: LocalWriteStorage = {
    async get(keys) {
      if (ownerAccess.protocolHeld) {
        const full = await storage.get(null)
        ownerAccess.recognize(full)
        return keys === null ? full : Object.fromEntries(keys.filter(key => Object.hasOwn(full, key)).map(key => [key, full[key]]))
      }
      if (ownerState.canonicalOwner.kind === "inactive") {
        const full = await storage.get(null)
        ownerAccess.recognize(full)
        if (!ownerAccess.protocolClassified && (Object.hasOwn(full, "consent:state") || Object.hasOwn(full, "consent:jobs"))) {
          ownerAccess.protocolClassified = true
          const read = readConsentDevice(full)
          ownerAccess.protocolHeld =
            !isJsonObject(full) ||
            read.kind !== "supported" ||
            !read.control ||
            read.control.state.kind !== "agreed" ||
            classifyConsentWork(full).some(view => view.kind !== "feature-settings" && ((view.kind !== "settings-import" && view.kind !== "sync-reset") || view.resume !== "current-agreement"))
          if (ownerAccess.protocolHeld) {
            ownerState.initialization = "consent-held"
            return keys === null ? full : Object.fromEntries(keys.filter(key => Object.hasOwn(full, key)).map(key => [key, full[key]]))
          }
        }
        if (
          classifyRetainedAuthority(full).kind === "canonical-archive" &&
          (!startup || ownerState.initialization !== "pending") &&
          (!ownerState.retainedController || (await ownerState.retainedController.capability.assertCurrent()) !== "current")
        ) {
          loseCanonical()
          return {}
        }
        return keys === null ? full : Object.fromEntries(keys.filter(key => Object.hasOwn(full, key)).map(key => [key, full[key]]))
      }
      const full = await storage.get(null)
      ownerAccess.recognize(full)
      if (!(await canonicalCurrent(full))) return {}
      if (!ownerAccess.running("recovery") && ownerState.canonicalOwner.kind === "active" && ownerState.canonicalOwner.checkpoint.pending.kind !== "none") return {}
      return keys === null ? full : Object.fromEntries(keys.filter(key => Object.hasOwn(full, key)).map(key => [key, full[key]]))
    },
    async set(items) {
      ownerAccess.refuse()
      if (disposed() || ownerAccess.protocolHeld) throw new Error("Owner execution is stopped")
      if (ownerState.canonicalOwner.kind !== "inactive" && !(await canonicalCurrent(await storage.get(null)))) throw new Error("Canonical authority is not current")
      if (ownerState.canonicalOwner.kind === "active") {
        if (!ownerAccess.running("recovery") && ownerState.canonicalOwner.checkpoint.pending.kind !== "none") throw new Error("Recovery continuation is pending")
        if (Object.hasOwn(items, interimConversionKey)) {
          if (!ownerAccess.running("recovery")) throw new Error("Only recovery may extend canonical evidence")
          expectedAuthorityRecord = items[interimConversionKey]
        }
      }
      if (disposed() || ownerAccess.protocolHeld) throw new Error("Owner execution is stopped")
      try {
        return await storage.set(items)
      } finally {
        if (expectedAuthorityRecord !== undefined && ownerState.canonicalOwner.kind === "active") {
          try {
            await canonicalCurrent(await storage.get(null))
          } catch {
            loseCanonical()
          }
          expectedAuthorityRecord = undefined
        }
      }
    }
  }
  function retainedHold(records: Readonly<Record<string, unknown>>): boolean {
    if (!hasInterimMarkers(records)) return false
    const active = ownerState.canonicalOwner
    return active.kind !== "active" || Object.keys(records).some(key => isRetainedMarkerKey(key) && !active.keys.has(key))
  }
  const local: LocalWriteStorage = {
    async get(keys) {
      const raw = await rawLocal.get(keys)
      if (!isJsonObject(raw)) {
        ownerState.agreementRevision++
        return raw
      }
      const records = snapshot(raw)
      if (keys === null || keys.includes(pendingSyncJoinKey)) {
        const checkpoint = readSyncJoinCheckpoint(records[pendingSyncJoinKey])
        ownerAccess.joinHeld = checkpoint.kind !== "absent" && !(checkpoint.kind === "valid" && checkpoint.checkpoint.phase === "off")
      }
      const names = keys === null ? new Set([...observedAgreementValues.keys(), ...Object.keys(records)]) : new Set(keys)
      for (const name of names) {
        const before = observedAgreementValues.get(name),
          present = Object.hasOwn(records, name)
        if (observedAgreementValues.has(name) ? !present || !sameConsentValue(before!, records[name]!) : observedComplete && present) ownerState.agreementRevision++
        if (observedAgreementValues.has(name) && name === "device" && !sameSyncJson(cacheDeviceAuthority(before), cacheDeviceAuthority(records[name]))) ownerState.sessionRevision++
        if (observedAgreementValues.has(name) && (name === "schema" || name === "consent:state") && !sameConsentValue(before!, records[name] ?? null)) ownerState.sessionRevision++
        if (present) observedAgreementValues.set(name, snapshot({ value: records[name]! }).value!)
        else observedAgreementValues.delete(name)
      }
      if (keys === null) observedComplete = true
      return records
    },
    set: items => rawLocal.set(items)
  }
  const agreementCreation = startup ? detachAgreement(startup.context) : undefined
  const agreementReviews = new WeakMap<AgreementReview, ReviewCapture>()
  function fencedSession(session: Extract<AccountRemovalHost, { kind: "fixture" }>["session"]): typeof session {
    return {
      async get() {
        await assertExternalAuthority()
        if (disposed() || ownerAccess.protocolHeld) throw new Error("Owner execution is stopped")
        const result = await session.get()
        await assertExternalAuthority()
        return result
      },
      async set(items) {
        await assertExternalAuthority()
        if (disposed() || ownerAccess.protocolHeld) throw new Error("Owner execution is stopped")
        return session.set(items)
      },
      async remove(keys) {
        await assertExternalAuthority()
        if (disposed() || ownerAccess.protocolHeld) throw new Error("Owner execution is stopped")
        return session.remove(keys)
      }
    }
  }
  const removalPort = deps.removal ?? { kind: "unavailable" }
  const removal: AccountRemovalHost =
    removalPort.kind === "unavailable"
      ? removalPort
      : {
          ...removalPort,
          session: fencedSession(removalPort.session),
          async removeLocal(keys) {
            await assertExternalAuthority()
            if (disposed() || ownerAccess.protocolHeld) throw new Error("Owner execution is stopped")
            return removalPort.removeLocal(keys)
          }
        }
  const session = removal.kind !== "unavailable" ? removal.session : deps.session && fencedSession(deps.session)
  const joinPort = deps.join ?? { kind: "unavailable" }
  const join: SyncJoinHost =
    joinPort.kind === "unavailable"
      ? joinPort
      : {
          ...joinPort,
          session: fencedSession(joinPort.session),
          async removeLocal(keys) {
            await assertExternalAuthority()
            if (disposed() || ownerAccess.protocolHeld) throw new Error("Owner execution is stopped")
            return joinPort.removeLocal(keys)
          }
        }
  const joinDeps = { local, host: join, stopped: () => disposed() || ownerAccess.protocolHeld || ownerState.claimConfirmation === "unconfirmed" }
  const removalLocal: LocalWriteStorage = {
    set: items => local.set(items),
    async get(keys) {
      const records = await local.get(keys)
      if (retainedHold(records)) {
        ownerState.interimResult ??= { kind: "stale", reason: "checkpoint" }
        ownerState.initialization = "interim-held"
        deactivate("stopped")
        listeners.clear()
        revokeViews()
        return {}
      }
      return records
    }
  }
  const sessionAccounts = new Map<AccountKey, number>()
  const sessionRevisionView = (): SessionRevision => ({ reset: ownerState.sessionRevision, accounts: new Map(sessionAccounts) })
  const autoAddCaptures = new Map<AutoAddLifetime, { readonly origin: JsonObject; readonly acct: AccountKey; readonly playlist: PlaylistId; readonly revision: SessionRevision }>()
  function autoAddCurrent(origin: UiOrigin, change: AutoAddChoiceChange): boolean {
    const saved = autoAddCaptures.get(change.lifetime)
    return (
      !!saved && saved.acct === change.acct && saved.playlist === change.playlist && sameSyncJson(saved.origin, origin) && sessionAccountCurrent(saved.revision, sessionRevisionView(), change.acct)
    )
  }
  const invalidateAccountSession = (acct: AccountKey) => {
    ownerState.keyExecution?.invalidateAccount(acct)
    sessionAccounts.set(acct, (sessionAccounts.get(acct) ?? 0) + 1)
  }
  const listeners = new Set<(event: SettingsEvent | SetupEvent) => void>()
  const viewListeners = new Set<(event: ConfirmedViewChange) => void>()
  const viewRevocations = new Set<() => void>()
  let lane: Promise<void> = Promise.resolve()
  const mutationPace =
    deps.syncMutationPace ??
    (() => {
      const now = startup ? 0 : deps.syncClock.now()
      return { nextInvocation: now + 5000, lastMonotonic: now, invalid: !Number.isFinite(now) || now < 0 || now + 5000 > Number.MAX_SAFE_INTEGER }
    })()

  const removalDependencies: AccountRemovalDependencies = {
    local: removalLocal,
    sync: sync,
    host: removal,
    authority: records => (retainedHold(records) ? { kind: "unavailable", reason: "startup" } : authority(records)),
    repairHistory: repairedHistory,
    isStopped: disposed,
    now: () => deps.now(),
    generation: () => deps.generation()
  }
  const importHost = deps.settingsImport ?? { kind: "unavailable" }
  const importExecution =
    importHost.kind !== "unavailable"
      ? createSettingsImportExecution({
          local: {
            async get(keys) {
              const records = await storage.get(keys)
              if (keys === null) ownerAccess.recognize(records)
              return records
            },
            async set(items) {
              if (disposed()) throw new Error("Writer disposed")
              await storage.set(items)
            }
          },
          cleanup: importHost,
          sync: deps.sync,
          now: deps.now,
          generation: deps.generation,
          stopped: disposed,
          async authority() {
            if (disposed() || ownerState.canonicalOwner.kind === "lost") return false
            const records = await storage.get(null)
            if (ownerState.canonicalOwner.kind === "active") return canonicalCurrent(records)
            return !retainedHold(records) && readConsentDevice(records).kind === "supported"
          },
          accepted(record) {
            ownerAccess.settle("import", true)
            cancelTicket()
            ownerCommands.join.cancelJoinPreparations()
            const accounts = new Set([
              ...record.plan.documents.changes.flatMap(change => (change.key.kind === "settings" ? [] : [change.key.acct])),
              ...record.plan.cleanup.accounts.map(account => account.acct)
            ])
            for (const acct of accounts) invalidateAccountSession(acct)
          },
          confirmed(record) {
            ownerAccess.settle("import", false)
            const accounts = [
              ...new Set([...record.plan.documents.changes.flatMap(change => (change.key.kind === "settings" ? [] : [change.key.acct])), ...record.plan.cleanup.accounts.map(account => account.acct)])
            ].sort()
            emitSettings("local")
            for (const acct of accounts) {
              if (record.plan.cleanup.accounts.some(account => account.acct === acct)) publishRemoval(acct, "local")
              else emit({ kind: "setup-changed", acct, source: "local" })
            }
          },
          uncertain() {
            ownerAccess.settle("import", true)
            cancelTicket()
            ownerState.sessionRevision++
          }
        })
      : undefined
  async function importTask<T>(run: () => Promise<T>): Promise<T> {
    ownerAccess.enter("import")
    try {
      return await run()
    } finally {
      ownerAccess.leave("import")
    }
  }
  async function resumeImportInLane(): Promise<SettingsImportResult | { readonly kind: "idle" }> {
    if (disposed()) return { kind: "unavailable", reason: "disposed" }
    const records = await storage.get(null)
    ownerAccess.recognize(records)
    if (!ownerAccess.pending("import")) return { kind: "idle" }
    if (!importExecution) return { kind: "unavailable", reason: "cleanup-host" }
    return importTask(() => importExecution.resume())
  }
  function publishRemoval(acct: AccountKey, source: "local" | "sync") {
    emit({ kind: "setup-changed", source, acct }, false)
    emitView({ kind: "account-removed", source, acct })
  }
  const guardedLocal: LocalWriteStorage = {
    set: items => removalLocal.set(items),
    async get(keys) {
      let records = await removalLocal.get(keys)
      if (disposed() || ownerAccess.protocolHeld || ownerAccess.joinHeld || ownerAccess.pending("import") || ownerAccess.blocking()) return {}
      if (ownerState.removalChecked) return records
      if (keys !== null) {
        // Joined Filter edits already require a complete read before any successful outcome.
        if (isJsonObject(records.device) && records.device.syncOn === true) return records
        records = await removalLocal.get(null)
      }
      if (!Object.hasOwn(records, pendingAccountRemovalKey)) {
        ownerState.removalChecked = true
        return records
      }
      const result = await ownerCommands.removal.completePendingRemoval()
      return result.kind === "committed" ? removalLocal.get(keys) : {}
    }
  }

  ownerState.keyExecution = createKeySettingsExecution({
    local: guardedLocal,
    sync,
    authority: records => (retainedHold(records) ? { kind: "unavailable", reason: "startup" } : authority(records)),
    repairHistory: repairedHistory,
    disposed,
    now: deps.now,
    generation: deps.generation,
    monotonic: () => deps.syncClock.now(),
    allocate: deps.allocateShortcut ?? (() => crypto.randomUUID().replaceAll("-", "").slice(0, 6)),
    resetRevision: () => ownerState.sessionRevision,
    accountRevision: acct => sessionAccounts.get(acct) ?? 0
  })

  function enqueue<T>(run: () => Promise<T>): Promise<T> {
    const work = lane.then(run)
    lane = work.then(
      () => {},
      () => {}
    )
    return work
  }

  function emitSettings(source: SettingsEvent["source"]) {
    emit({ kind: "settings-changed", source })
  }

  function revokeViews() {
    ownerState.keyExecution?.revoke()
    viewListeners.clear()
    const stops = [...viewRevocations]
    viewRevocations.clear()
    for (const stop of stops) {
      try {
        stop()
      } catch {}
    }
  }
  function sameViewValue(left: unknown, right: unknown): boolean {
    return isJsonValue(left) && isJsonValue(right) && sameSyncJson(left, right)
  }
  function emitView(event: ConfirmedViewChange) {
    for (const listener of [...viewListeners]) {
      if (disposed() || ownerAccess.protocolHeld || ownerState.claimConfirmation === "unconfirmed") break
      if (!viewListeners.has(listener)) continue
      try {
        void Promise.resolve(listener(event)).catch(() => {})
      } catch {}
    }
  }

  function emit(event: SettingsEvent | SetupEvent, publishView = true) {
    if (publishView) emitView(event)
    for (const listener of [...listeners]) {
      if (disposed() || ownerAccess.protocolHeld) break
      if (!listeners.has(listener)) continue
      try {
        void Promise.resolve(listener(event)).catch(() => {})
      } catch {}
    }
  }

  function cancelTicket() {
    ownerState.syncTicket?.cancel()
    ownerState.syncTicket = undefined
  }

  function deactivate(kind: "inactive" | "stopped" | "disposed") {
    cancelTicket()
    if (kind === "stopped" || kind === "disposed") revokeViews()
    if (ownerState.writerLifetime.kind === "active") ownerState.writerLifetime.unsubscribe()
    if (ownerState.writerLifetime.kind !== "disposed" && (ownerState.writerLifetime.kind !== "stopped" || kind === "disposed")) ownerState.writerLifetime = { kind }
  }

  function observeOff(syncOn: boolean) {
    if (!syncOn) deactivate("inactive")
  }

  function disposed() {
    return ownerState.writerLifetime.kind === "disposed"
  }
  function subscriptionsClosed() {
    return (
      ownerAccess.protocolHeld ||
      ownerState.claimConfirmation === "unconfirmed" ||
      disposed() ||
      ownerState.initialization === "interim-held" ||
      ownerState.initialization === "failed" ||
      ownerState.initialization === "newer-layout"
    )
  }
  function listen(listener: (event: SettingsEvent | SetupEvent) => void): () => void {
    if (subscriptionsClosed()) return () => {}
    // Each registration has an independent, idempotent lifetime.
    const registered = (event: SettingsEvent | SetupEvent) => listener(event)
    listeners.add(registered)
    return () => {
      listeners.delete(registered)
    }
  }
  function removalOrigin(origin: UiOrigin): Extract<RemovalResult, { kind: "result" }> | undefined {
    if (!isJsonObject(origin) || origin.kind !== "ui" || !Number.isSafeInteger(origin.windowId) || origin.windowId < 0) return { kind: "result", result: { refused: "invalid" } }
    if (origin.incognito !== false) return { kind: "result", result: { refused: "private" } }
  }

  function agreementJson(raw: unknown): JsonObject {
    if (!isJsonObject(raw)) throw new TypeError("Invalid agreement JSON")
    return snapshot(raw)
  }
  function agreementSame(left: unknown, right: unknown): boolean {
    return isJsonValue(left) && isJsonValue(right) && sameSyncJson(left, right)
  }
  function agreementBarrier() {
    importExecution?.revoke()
    ownerState.sessionRevision++
    ownerCommands.join.cancelJoinPreparations()
    ownerState.claimConfirmation = "unconfirmed"
    ownerState.agreementRevision++
    deactivate("stopped")
    listeners.clear()
    revokeViews()
  }
  const writer: Pick<LocalFilterWriter, "subscribe" | "subscribeSetup" | "subscribeView" | "dispose"> = {
    subscribe(fn) {
      return listen(event => (event.kind === "settings-changed" ? fn(event) : undefined))
    },
    subscribeSetup(fn) {
      return listen(event => (event.kind === "setup-changed" ? fn(event) : undefined))
    },
    subscribeView(fn, revoked = () => {}) {
      if (subscriptionsClosed()) return () => {}
      const registered = (event: ConfirmedViewChange) => fn(event)
      viewListeners.add(registered)
      const stop = () => revoked()
      viewRevocations.add(stop)
      return () => {
        viewListeners.delete(registered)
        viewRevocations.delete(stop)
      }
    },
    dispose() {
      ownerCommands.join.cancelJoinPreparations()
      autoAddCaptures.clear()
      ownerState.agreementRevision++
      ownerState.ownerEpoch++
      listeners.clear()
      revokeViews()
      deactivate("disposed")
      return lane.then(ownerCommands.authority.releaseCapabilities)
    }
  }
  return {
    ownerDeps: deps,
    ownerStartup: startup,
    ownerState,
    ownerCommands,
    ownerAccess,
    ownerStorage: storage,
    canonicalCurrent,
    assertExternalAuthority,
    ownerSync: sync,
    rawLocal,
    retainedHold,
    ownerLocal: local,
    agreementCreation,
    agreementReviews,
    fencedSession,
    removalPort,
    ownerRemoval: removal,
    ownerSession: session,
    ownerJoin: join,
    joinDeps,
    removalLocal,
    sessionAccounts,
    sessionRevisionView,
    autoAddCaptures,
    autoAddCurrent,
    invalidateAccountSession,
    settingsListeners: listeners,
    ownerViewListeners: viewListeners,
    mutationPace,
    removalDependencies,
    importExecution,
    importTask,
    resumeImportInLane,
    publishRemoval,
    guardedLocal,
    ownerEnqueue: enqueue,
    emitSettings,
    revokeViews,
    sameViewValue,
    emitView,
    ownerEmit: emit,
    cancelTicket,
    deactivate,
    observeOff,
    ownerDisposed: disposed,
    removalOrigin,
    agreementJson,
    agreementSame,
    agreementBarrier,
    writer
  }
}
