import { CONSENT_VERSION, decodeDevice, decodeSyncState, decodeSyncMeta, documentKey, type SyncOpaqueWrite } from "../../shared/model"
import {
  pendingSyncJoinKey,
  readSyncJoinCheckpoint,
  transitionSyncJoin,
  joinJson,
  sameJoinStored,
  type SyncJoinCheckpoint,
  type AcceptedJoinEffect,
  type JoinOutboundDebt
} from "./sync-join-persistence"
import { readJoinLocal, readJoinRemote, prepareReconcileEffect, projectJoinDebt, finishJoinEffect, setJoinStage, retireJoin, type SyncJoinResult } from "./sync-join-execution"
import type { JsonObject } from "../../shared/contracts/json"
import { planSyncWrite, sameSyncJson } from "./sync-write-admission"
import { projectSyncWrite, readSyncDocument } from "./sync-codec"
import { readSyncInventory } from "./sync-inventory"
import { planSupersededChunkCleanup, planSyncTombstoneCleanup } from "./tombstone-expiry"
import { type SyncEvent, snapshot, authority, repairedHistory, type Owner } from "./owner-coordinator"
import type { SyncFlushResult, FlushSource } from "./local-filter-writer"
import { isJsonObject } from "../../shared/contracts/json"

function diagnostic(error: unknown): NonNullable<SyncOpaqueWrite["diagnostic"]> {
  if (typeof error === "string") return { name: null, message: error }
  if (error === null || (typeof error !== "object" && typeof error !== "function")) return { name: null, message: null }
  try {
    const name = Object.getOwnPropertyDescriptor(error, "name")
    const message = Object.getOwnPropertyDescriptor(error, "message")
    return {
      name: name && "value" in name && typeof name.value === "string" ? name.value : null,
      message: message && "value" in message && typeof message.value === "string" ? message.value : null
    }
  } catch {
    return { name: null, message: null }
  }
}

function recoveryHistory(raw: JsonObject, gate: SyncOpaqueWrite["gate"], error?: { value: unknown }): JsonObject {
  const previous = isJsonObject(raw.opaqueWrite) ? raw.opaqueWrite : undefined
  const savedDiagnostic = error ? { ...(isJsonObject(previous?.diagnostic) ? previous.diagnostic : {}), ...diagnostic(error.value) } : (previous?.diagnostic ?? null)
  const next = { ...raw }
  if (gate === null && savedDiagnostic === null) delete next.opaqueWrite
  else
    next.opaqueWrite = {
      ...previous,
      gate:
        gate === null
          ? null
          : {
              ...(isJsonObject(previous?.gate) ? previous.gate : {}),
              ...gate
            },
      diagnostic: savedDiagnostic
    }
  decodeSyncState(next)
  return next
}

/** Sync flush: the sync event clock, the paced flush of local documents to the synced copy, and the sync join history it completes. */
export function createOwnerFlush(owner: Owner) {
  // The status the latest flush read, so settling it costs nothing while it stays the same.
  let flushedStatus: ReturnType<typeof decodeSyncState>["status"] | undefined
  let hold: { mono: number; wall: number } | undefined

  function clock() {
    const mono = owner.ownerDeps.syncClock.now(),
      wall = owner.ownerDeps.syncClock.wallNow()
    if (!Number.isFinite(mono) || mono < owner.mutationPace.lastMonotonic || mono < 0 || mono + 60000 > Number.MAX_SAFE_INTEGER) owner.mutationPace.invalid = true
    if (owner.mutationPace.invalid || !Number.isSafeInteger(wall) || wall < 0 || !Number.isSafeInteger(wall + 60000)) return
    owner.mutationPace.lastMonotonic = mono
    return { mono, wall }
  }

  function ingress(kind: SyncEvent["kind"]): SyncEvent | undefined {
    const time = clock()
    return time ? { kind, ...time, epoch: owner.ownerState.ownerEpoch } : undefined
  }

  function admitted(event: SyncEvent | undefined, time: { mono: number; wall: number }) {
    return event !== undefined && event.epoch === owner.ownerState.ownerEpoch && (!hold || (event.mono >= hold.mono && event.wall >= hold.wall && time.mono >= hold.mono && time.wall >= hold.wall))
  }

  function recoveryDeferral(time: { mono: number; wall: number }): SyncFlushResult {
    const notBefore = Math.max(owner.mutationPace.nextInvocation, owner.ownerState.quietUntil, hold?.mono ?? 0, time.mono + Math.max(0, (hold?.wall ?? 0) - time.wall))
    return Number.isFinite(notBefore) && notBefore <= Number.MAX_SAFE_INTEGER ? { kind: "deferred", notBefore } : { kind: "unavailable" }
  }

  async function loadRecovery(records: JsonObject): Promise<JsonObject | undefined> {
    const raw = records.sync
    if (!isJsonObject(raw)) return
    const gate = decodeSyncState(raw).opaqueWrite?.gate
    if (!gate || (owner.ownerState.observedGate !== undefined && sameSyncJson(gate, owner.ownerState.observedGate))) return records
    const time = clock()
    if (!time) return
    owner.ownerState.ownerEpoch++
    owner.cancelTicket()
    const floor = Math.max(time.mono + 60000, time.mono + Math.max(0, gate.notBefore - time.wall))
    if (!Number.isFinite(floor) || floor > Number.MAX_SAFE_INTEGER) {
      owner.mutationPace.invalid = true
      return
    }
    hold = { mono: floor, wall: gate.notBefore }
    if (gate.kind === "pending") {
      const next = recoveryHistory(raw, { kind: "held", notBefore: Math.max(gate.notBefore, time.wall + 60000) })
      const expected = { ...snapshot(records), sync: next }
      await owner.ownerLocal.set({ sync: next })
      const confirmed = await owner.ownerLocal.get(null)
      if (owner.ownerDisposed() || !isJsonObject(confirmed) || !sameSyncJson(expected, confirmed)) return
      hold.wall = Math.max(hold.wall, time.wall + 60000)
      owner.ownerState.observedGate = isJsonObject(next.opaqueWrite) ? next.opaqueWrite.gate : undefined
      return expected
    }
    owner.ownerState.observedGate = { ...gate }
    return records
  }

  // The cleanup turn: one paced remove of G18's expired synced tombstones this browser no longer holds and of ADR 0015's
  // superseded chunks, never in a push's opportunity.
  async function cleanSyncedCopy(event: SyncEvent | undefined, records: JsonObject, remote: JsonObject): Promise<SyncFlushResult> {
    const port = owner.ownerDeps.sync
    if (!port.remove || (event?.kind !== "start" && event?.kind !== "sync")) return { kind: "idle" }
    const time = clock()
    if (!time) return { kind: "unavailable" }
    const observed = { local: records, sync: remote, wall: time.wall },
      keys = [...planSyncTombstoneCleanup(observed), ...planSupersededChunkCleanup(observed)].sort()
    if (keys.length === 0) return { kind: "idle" }
    if (!admitted(event, time)) return { kind: "unavailable" }
    const notBefore = Math.max(owner.ownerState.quietUntil, owner.mutationPace.nextInvocation)
    if (time.mono < notBefore) return { kind: "deferred", notBefore }
    const current = await owner.guardedLocal.get(null),
      latest = await owner.ownerSync.get()
    if (owner.ownerDisposed() || !isJsonObject(current) || !sameSyncJson(records, current) || !isJsonObject(latest) || !sameSyncJson(remote, latest)) return { kind: "unavailable" }
    const invoked = clock()
    if (!invoked || !admitted(event, invoked)) return { kind: "unavailable" }
    if (invoked.mono < notBefore) return { kind: "deferred", notBefore }
    owner.cancelTicket()
    owner.mutationPace.nextInvocation = invoked.mono + 5000
    await owner.assertExternalAuthority()
    await port.remove(keys)
    const after = await owner.ownerSync.get()
    if (owner.ownerDisposed() || !isJsonObject(after) || keys.some(key => Object.hasOwn(after, key))) return { kind: "unavailable" }
    return { kind: "cleaned", removed: keys }
  }

  async function attempt(event: SyncEvent | undefined): Promise<SyncFlushResult> {
    if (owner.ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable" }
    let result: SyncFlushResult
    try {
      result = await flush(event)
    } catch (error) {
      owner.deactivate("stopped")
      throw error
    }
    if (result.kind === "acknowledgement-failed" || result.kind === "unconfirmed") owner.deactivate("stopped")
    if (result.kind !== "deferred") owner.cancelTicket()
    // Deciding needs no IO, so a status that stays the same doesn't even cost the flush an extra turn.
    const status = statusAfter(result)
    if (status)
      try {
        await writeStatus(status)
      } catch {}
    return result
  }

  // SYNC-17 and SYNC-23: the status says when the synced copy went over the browsers' quota, which stops this browser
  // pushing until room frees up, and when another browser wrote a document version this one can't read.
  function statusAfter(result: SyncFlushResult): "ok" | "full" | "update-needed" | undefined {
    if (result.kind !== "blocked" && result.kind !== "pushed" && result.kind !== "idle" && result.kind !== "cleaned" && result.kind !== "reconciled") return
    const seen = flushedStatus
    flushedStatus = undefined
    let wanted: "ok" | "full" | "update-needed" = result.kind === "blocked" ? "full" : "ok"
    if (wanted === "ok" && owner.ownerState.observedJoinRemote) {
      const inventory = readSyncInventory({ items: Object.entries(owner.ownerState.observedJoinRemote).map(([key, value]) => ({ key, value })) })
      // A flush with nothing to send proves no room, so a copy still over the quota stays full until something is removed.
      if (
        inventory.kind === "read" &&
        inventory.occupancy.kind === "full" &&
        projectSyncWrite({ current: Object.entries(owner.ownerState.observedJoinRemote).map(([key, value]) => ({ key, value })), set: [], limits: "quota" }).kind === "full"
      )
        wanted = "full"
      else if (inventory.kind === "read" && inventory.documents.some(entry => entry.result.kind === "newer-version")) wanted = "update-needed"
    }
    // The flush already read the status, so a status that stays the same costs no read or write.
    return seen === undefined || seen === wanted ? undefined : wanted
  }
  async function writeStatus(status: "ok" | "full" | "update-needed") {
    const records = await owner.guardedLocal.get(null)
    const ready = authority(records)
    if (owner.ownerDisposed() || ready.kind !== "ready" || !ready.device.syncOn || !ready.history || !isJsonObject(records)) return
    if (decodeSyncState(ready.history.raw).status === status || owner.ownerDisposed()) return
    const before = snapshot(records),
      next = { ...ready.history.raw, status }
    await owner.guardedLocal.set({ sync: next })
    const confirmed = await owner.guardedLocal.get(null)
    if (owner.ownerDisposed() || !isJsonObject(confirmed) || !sameSyncJson(snapshot({ ...before, sync: next }), confirmed)) {
      owner.ownerState.claimConfirmation = "unconfirmed"
      owner.deactivate("stopped")
    }
  }

  async function flush(event: SyncEvent | undefined): Promise<SyncFlushResult> {
    let records = await (owner.ownerAccess.joinHeld ? owner.ownerLocal : owner.guardedLocal).get(null)
    if (owner.retainedHold(records)) return { kind: "unavailable" }
    const checkpoint = readSyncJoinCheckpoint(records[pendingSyncJoinKey])
    if (checkpoint.kind === "valid" && checkpoint.checkpoint.phase === "choice" && isJsonObject(records)) {
      const remote = await readJoinSync()
      if (isJsonObject(remote)) await signalJoinHistory(records, remote)
      return { kind: "unavailable" }
    }
    if (checkpoint.kind === "valid" && checkpoint.checkpoint.phase === "outbound" && isJsonObject(records)) {
      const result = await flushJoin(event, records, checkpoint.checkpoint.debt)
      if (result.kind === "unconfirmed" || result.kind === "acknowledgement-failed") owner.agreementBarrier()
      return result
    }
    if (checkpoint.kind !== "absent" && !(checkpoint.kind === "valid" && checkpoint.checkpoint.phase === "off")) return { kind: "unavailable" }
    let ready = authority(records)
    if (owner.ownerDisposed() || ready.kind !== "ready") return { kind: "unavailable" }
    owner.observeOff(ready.device.syncOn)
    if (!ready.device.syncOn) return { kind: "idle" }
    if (!isJsonObject(records)) return { kind: "unavailable" }
    const loaded = await loadRecovery(snapshot(records))
    if (!loaded || owner.ownerDisposed()) return { kind: "unavailable" }
    records = loaded
    ready = authority(records)
    if (ready.kind !== "ready") return { kind: "unavailable" }
    flushedStatus = ready.history ? decodeSyncState(ready.history.raw).status : undefined
    const time = clock()
    if (!time) {
      owner.cancelTicket()
      return { kind: "unavailable" }
    }
    if (hold && !admitted(event, time)) {
      owner.cancelTicket()
      return recoveryDeferral(time)
    }
    const observedRemote = await readJoinSync()
    if (isJsonObject(records) && isJsonObject(observedRemote) && (await signalJoinHistory(records, observedRemote))) return { kind: "unavailable" }
    let plan = planSyncWrite({ local: records, sync: observedRemote, intent: { kind: "flush" } })
    // A cleanup turn only removes keys, so it can free the room a refused push needs, and the next flush plans it again.
    if (plan.kind === "refused" && plan.reason === "sync-full" && isJsonObject(records) && isJsonObject(observedRemote)) {
      const cleanup = await cleanSyncedCopy(event, records, observedRemote)
      return cleanup.kind === "idle" ? { kind: "blocked" } : cleanup
    }
    if (plan.kind === "refused") return plan.reason === "sync-full" ? { kind: "blocked" } : { kind: "unavailable" }
    if (plan.kind !== "planned") return { kind: "unavailable" }
    if (plan.sent.length + plan.repairs.length === 0 && isJsonObject(records) && isJsonObject(observedRemote)) {
      const cleanup = await cleanSyncedCopy(event, records, observedRemote)
      if (cleanup.kind !== "idle") return cleanup
    }
    if (plan.sent.length === 0 && plan.repairs.length === 0) return { kind: "idle" }
    let prearmed: JsonObject | undefined
    if (plan.sent.length > 0) {
      const before = clock()
      if (!before || !admitted(event, before)) return { kind: "unavailable" }
      const notBefore = Math.max(owner.ownerState.quietUntil, owner.mutationPace.nextInvocation)
      if (before.mono < notBefore) return { kind: "deferred", notBefore }
      if (!isJsonObject(records) || !isJsonObject(records.sync)) return { kind: "unavailable" }
      const baseline = snapshot(records)
      const current = await owner.guardedLocal.get(null)
      if (owner.ownerDisposed() || !isJsonObject(current) || !sameSyncJson(baseline, current)) return { kind: "unavailable" }
      const pending = recoveryHistory(records.sync, { kind: "pending", notBefore: before.wall + 60000 })
      prearmed = { ...baseline, sync: pending }
      await owner.guardedLocal.set({ sync: pending })
      const confirmed = await owner.guardedLocal.get(null)
      if (owner.ownerDisposed() || !isJsonObject(confirmed) || !sameSyncJson(prearmed, confirmed)) return { kind: "unavailable" }
      owner.ownerState.observedGate = isJsonObject(pending.opaqueWrite) ? pending.opaqueWrite.gate : undefined
      const remote = await owner.ownerSync.get()
      const latest = await owner.guardedLocal.get(null)
      if (owner.ownerDisposed() || !isJsonObject(latest) || !sameSyncJson(prearmed, latest)) return { kind: "unavailable" }
      const currentReady = authority(latest)
      if (currentReady.kind !== "ready" || !currentReady.device.syncOn) return { kind: "unavailable" }
      const replanned = planSyncWrite({ local: latest, sync: remote, intent: { kind: "flush" } })
      if (replanned.kind === "refused") return replanned.reason === "sync-full" ? { kind: "blocked" } : { kind: "unavailable" }
      if (replanned.kind !== "planned" || !sameSyncJson(plan.metadata, replanned.metadata)) return { kind: "unavailable" }
      if (replanned.sent.length === 0 && replanned.repairs.length === 0) return { kind: "unavailable" }
      plan = replanned
    }
    const source: FlushSource = plan.sent.length > 0 ? { kind: "set", sent: plan.sent, repairs: plan.repairs } : { kind: "readback", repairs: plan.repairs }
    if (source.kind === "set") {
      const invoked = clock()
      if (!invoked || !admitted(event, invoked)) return { kind: "unavailable" }
      const invokedAt = invoked.mono
      const notBefore = Math.max(owner.ownerState.quietUntil, owner.mutationPace.nextInvocation)
      if (invokedAt < notBefore) return { kind: "deferred", notBefore }
      owner.cancelTicket()
      owner.mutationPace.nextInvocation = invokedAt + 5000
      try {
        await owner.assertExternalAuthority()
      } catch {
        return { kind: "unavailable" }
      }
      try {
        await owner.ownerDeps.sync.set(Object.fromEntries(plan.items.map(item => [item.key, item.value])))
      } catch (error) {
        let rejected: ReturnType<typeof clock>
        let clockError: { error: unknown } | undefined
        try {
          rejected = clock()
        } catch (error) {
          clockError = { error }
        }
        owner.ownerState.ownerEpoch++
        owner.cancelTicket()
        hold = rejected ? { mono: rejected.mono + 60000, wall: rejected.wall + 60000 } : { mono: Infinity, wall: Number.MAX_SAFE_INTEGER }
        try {
          if (clockError) throw clockError.error
          if (!rejected || !prearmed) throw new TypeError("Recovery clock unavailable")
          const current = await owner.guardedLocal.get(null)
          if (owner.ownerDisposed() || !isJsonObject(current) || !sameSyncJson(prearmed, current) || !isJsonObject(current.sync)) {
            throw new TypeError("Recovery authority changed")
          }
          const finalizing = clock()
          if (!finalizing) throw new TypeError("Recovery clock unavailable")
          hold.wall = Math.max(hold.wall, finalizing.wall + 60000)
          const held = recoveryHistory(current.sync, { kind: "held", notBefore: hold.wall }, { value: error })
          const expected = { ...snapshot(current), sync: held }
          await owner.guardedLocal.set({ sync: held })
          const confirmed = await owner.guardedLocal.get(null)
          if (!isJsonObject(confirmed) || !sameSyncJson(expected, confirmed)) throw new TypeError("Recovery persistence unconfirmed")
          owner.ownerState.observedGate = isJsonObject(held.opaqueWrite) ? held.opaqueWrite.gate : undefined
        } catch (persistenceError) {
          return { kind: "sync-set-failed", error, sent: plan.sent, recoveryPersistence: { error: persistenceError } }
        }
        return { kind: "sync-set-failed", error, sent: plan.sent }
      }
      hold = undefined
    }
    let latest, postflight, remoteSnapshot
    try {
      latest = await owner.guardedLocal.get(null)
      const current = authority(latest)
      if (current.kind !== "ready" || !current.device.syncOn || !current.history || current.history.joined !== ready.history?.joined || !sameSyncJson(current.rawDevice, ready.rawDevice)) {
        return source.kind === "set" ? { kind: "unconfirmed", sent: plan.sent, cause: { kind: "authority" } } : { kind: "unavailable" }
      }
      remoteSnapshot = await owner.ownerSync.get()
      postflight = planSyncWrite({ local: latest, sync: remoteSnapshot, intent: { kind: "flush" } })
    } catch (error) {
      if (source.kind === "set") return { kind: "unconfirmed", sent: plan.sent, cause: { kind: "read-failed", error } }
      throw error
    }
    const captured = [...plan.sent, ...plan.repairs]
    const remoteItems = Object.entries(remoteSnapshot).map(([key, value]) => ({ key, value }))
    if (
      postflight.kind !== "planned" ||
      !sameSyncJson(plan.metadata, postflight.metadata) ||
      captured.some(record => {
        const raw = latest[record.name]
        const remote = readSyncDocument({ key: record.key, items: remoteItems })
        return !isJsonObject(raw) || !sameSyncJson(record.document, raw) || (remote.kind !== "value" && remote.kind !== "deleted") || !sameSyncJson(record.document, remote.json)
      })
    ) {
      return source.kind === "set" ? { kind: "unconfirmed", sent: plan.sent, cause: { kind: "readback" } } : { kind: "unavailable" }
    }
    const rawHistory = latest.sync
    if (!isJsonObject(rawHistory)) throw new TypeError("Missing current history")
    let next = repairedHistory(rawHistory, captured)
    if (prearmed || owner.ownerState.observedGate !== undefined) {
      const cleared = recoveryHistory(next ?? rawHistory, null)
      if (!sameSyncJson(cleared, rawHistory)) next = cleared
    }
    if (next) {
      try {
        const baseline = await owner.guardedLocal.get(null)
        if (owner.ownerDisposed() || !isJsonObject(baseline) || !isJsonObject(latest) || !sameSyncJson(latest, baseline)) {
          return source.kind === "set" ? { kind: "unconfirmed", sent: plan.sent, cause: { kind: "authority" } } : { kind: "unavailable" }
        }
        await owner.guardedLocal.set({ sync: next })
        const confirmed = await owner.guardedLocal.get(null)
        if (owner.ownerDisposed() || !isJsonObject(confirmed) || !sameSyncJson({ ...baseline, sync: next }, confirmed)) {
          return source.kind === "set" ? { kind: "unconfirmed", sent: plan.sent, cause: { kind: "readback" } } : { kind: "unavailable" }
        }
        owner.ownerState.observedGate = undefined
        hold = undefined
      } catch (error) {
        return { kind: "acknowledgement-failed", error, source }
      }
    }
    return source.kind === "set" ? { kind: "pushed", sent: plan.sent, repaired: plan.repairs } : next ? { kind: "reconciled", repaired: plan.repairs } : { kind: "idle" }
  }

  async function signalJoinHistory(records: JsonObject, remote: JsonObject): Promise<boolean> {
    const metadata = remote["s:meta"]
    if (!isJsonObject(metadata) || !isJsonObject(records.device) || !isJsonObject(records.sync)) return false
    try {
      const supported = decodeSyncMeta(metadata)
      if (supported.v !== 1 || supported.reset === true) return false
    } catch {
      return false
    }
    const device = decodeDevice(records.device),
      history = decodeSyncState(records.sync)
    if (!device.syncOn || device.consent?.v !== CONSENT_VERSION || history.joined === null) return false
    const read = readSyncJoinCheckpoint(records[pendingSyncJoinKey])
    const existing = read.kind === "valid" ? read.checkpoint : undefined
    if (read.kind !== "absent" && !existing) return true
    const expected = existing?.phase === "outbound" ? decodeSyncMeta(existing.debt.target.metadata).id : history.joined
    if (metadata.id === expected && existing?.phase !== "choice") return false
    if (existing?.phase === "accepted" || existing?.phase === "off") return true
    if (existing?.phase === "choice" && sameSyncJson(existing.observedMetadata, metadata)) return true
    const suspended = existing?.phase === "outbound" ? ({ kind: "outbound", debt: existing.debt } as const) : existing?.phase === "choice" ? existing.suspended : ({ kind: "none" } as const)
    const checkpoint: SyncJoinCheckpoint = { v: read.kind === "valid" ? 2 : 1, kind: "sync-join", phase: "choice", lastJoined: history.joined, observedMetadata: metadata, suspended }
    const record = transitionSyncJoin(read.kind === "valid" ? read.raw : undefined, checkpoint)
    owner.cancelTicket()
    const write = await setJoinStage(owner.joinDeps, "debt", records, { [pendingSyncJoinKey]: record })
    if (write.kind !== "resolved" && write.kind !== "rejected") joinOutcome(write)
    return true
  }
  async function flushJoin(event: SyncEvent | undefined, initial: JsonObject, debt: JoinOutboundDebt): Promise<SyncFlushResult> {
    const mutations: Extract<SyncJoinResult, { kind: "committed" }>["mutations"][number][] = []
    const valid = (records: JsonObject) => {
      const state = readJoinLocal(records)
      if (state.kind !== "local" || !isJsonObject(records.device) || !isJsonObject(records.sync)) return false
      const device = decodeDevice(records.device),
        history = decodeSyncState(records.sync)
      return (
        device.syncOn &&
        device.id === debt.deviceId &&
        owner.agreementSame(device.consent, debt.consent) &&
        history.joined === decodeSyncMeta(debt.target.metadata).id &&
        debt.selectedDocuments.length === state.documents.length &&
        debt.selectedDocuments.every(x => sameJoinStored(records, documentKey(x.key), { kind: "present", value: x.document }))
      )
    }
    if (!valid(initial)) return { kind: "unavailable" }
    let loaded: JsonObject | undefined
    try {
      loaded = await loadRecovery(snapshot(initial))
    } catch (error) {
      owner.agreementBarrier()
      throw error
    }
    if (!loaded) owner.agreementBarrier()
    if (!loaded || owner.ownerDisposed()) return { kind: "unavailable" }
    let baseline = loaded
    const time = clock()
    if (!time) return { kind: "unavailable" }
    let remote = await readJoinSync()
    if (!isJsonObject(remote)) return { kind: "unavailable" }
    if (await signalJoinHistory(baseline, remote)) return { kind: "unavailable" }
    let plan = projectJoinDebt(debt, remote)
    if (plan.kind === "unavailable" && (plan.reason === "changed-generation" || plan.reason === "history")) {
      const observed = readJoinRemote(remote)
      if (observed.kind !== "remote") return { kind: "unavailable" }
      const current = await owner.ownerLocal.get(null)
      if (!isJsonObject(current) || !sameSyncJson(current, baseline) || !valid(current) || owner.ownerDisposed()) return { kind: "unavailable" }
      const prepared = prepareReconcileEffect({ local: current, remote: observed, debt, at: owner.ownerDeps.now(), generation: owner.ownerDeps.generation })
      if (prepared.kind !== "prepared") return prepared.kind === "refused" && prepared.reason === "sync-full" ? { kind: "blocked" } : { kind: "unavailable", reason: "changed-generation" }
      const recheckedLocal = await owner.ownerLocal.get(null),
        recheckedRemote = await readJoinSync()
      if (!isJsonObject(recheckedLocal) || !sameSyncJson(recheckedLocal, current) || !isJsonObject(recheckedRemote) || !sameSyncJson(recheckedRemote, remote) || owner.ownerDisposed())
        return { kind: "unavailable" }
      const accepted: SyncJoinCheckpoint & { phase: "accepted" } = { v: 2, kind: "sync-join", phase: "accepted", effect: prepared.effect }
      const record = transitionSyncJoin(joinJson(current[pendingSyncJoinKey]), accepted)
      const write = await setJoinStage(owner.joinDeps, "accept", current, { [pendingSyncJoinKey]: record })
      if (write.kind !== "resolved" && write.kind !== "rejected") return { kind: "reconciliation-held", result: joinOutcome(write) }
      const completed = await finishJoinEffect(owner.joinDeps, { ...current, [pendingSyncJoinKey]: record }, accepted, [{ stage: "accept", write }])
      joinOutcome(completed)
      if (completed.kind !== "committed") return completed.kind === "cancelled" ? { kind: "unavailable" } : { kind: "reconciliation-held", result: completed }
      publishJoinCompletion(prepared.effect, completed)
      mutations.push(...completed.mutations)
      debt = prepared.effect.debt
      if (completed.replication === "confirmed")
        return { kind: "reconciled", repaired: debt.selectedDocuments.map(x => ({ key: x.key, name: documentKey(x.key), gen: String(x.document.gen), document: x.document })) }
      const completedLocal = await owner.ownerLocal.get(null)
      if (!isJsonObject(completedLocal) || !valid(completedLocal) || owner.ownerDisposed()) {
        owner.agreementBarrier()
        return { kind: "unavailable" }
      }
      baseline = completedLocal
      remote = await readJoinSync()
      if (!isJsonObject(remote) || (await signalJoinHistory(baseline, remote))) return { kind: "unavailable" }
      plan = projectJoinDebt(debt, remote)
    }
    if (hold && !admitted(event, time)) return recoveryDeferral(time)
    if (plan.kind !== "planned")
      return plan.kind === "refused" && plan.reason === "sync-full"
        ? { kind: "blocked" }
        : plan.kind === "unavailable" && plan.reason === "changed-generation"
          ? { kind: "unavailable", reason: "changed-generation" }
          : { kind: "unavailable" }
    if (plan.items.length) {
      const before = clock()
      if (!before || !admitted(event, before)) return recoveryDeferral(time)
      const notBefore = Math.max(owner.mutationPace.nextInvocation, owner.ownerState.quietUntil)
      if (before.mono < notBefore) return { kind: "deferred", notBefore }
      if (!isJsonObject(baseline.sync)) return { kind: "unavailable" }
      const pending = recoveryHistory(baseline.sync, { kind: "pending", notBefore: before.wall + 60000 })
      const write = await setJoinStage(owner.joinDeps, "debt", baseline, { sync: pending })
      if (write.kind !== "resolved" && write.kind !== "rejected") {
        joinOutcome(write)
        return { kind: "unavailable" }
      }
      mutations.push({ stage: "debt", write })
      baseline = { ...baseline, sync: pending }
      owner.ownerState.observedGate = isJsonObject(pending.opaqueWrite) ? pending.opaqueWrite.gate : undefined
      remote = await readJoinSync()
      const current = await owner.ownerLocal.get(null)
      if (owner.ownerDisposed() || !isJsonObject(current) || !sameSyncJson(current, baseline) || !valid(current) || !isJsonObject(remote)) {
        owner.agreementBarrier()
        return { kind: "unavailable" }
      }
      if (await signalJoinHistory(baseline, remote)) return { kind: "unavailable" }
      plan = projectJoinDebt(debt, remote)
      if (plan.kind !== "planned")
        return plan.kind === "refused" && plan.reason === "sync-full"
          ? { kind: "blocked" }
          : plan.kind === "unavailable" && plan.reason === "changed-generation"
            ? { kind: "unavailable", reason: "changed-generation" }
            : { kind: "unavailable" }
    }
    const sent = plan.sent
    const expectedRemote = { ...remote, ...Object.fromEntries(plan.items.map(x => [x.key, x.value])) }
    if (plan.items.length) {
      const invoked = clock()
      if (!invoked || !admitted(event, invoked)) return { kind: "unavailable" }
      const notBefore = Math.max(owner.mutationPace.nextInvocation, owner.ownerState.quietUntil)
      if (invoked.mono < notBefore) return { kind: "deferred", notBefore }
      owner.mutationPace.nextInvocation = invoked.mono + 5000
      owner.cancelTicket()
      try {
        await owner.ownerSync.set(Object.fromEntries(plan.items.map(x => [x.key, x.value])))
      } catch (error) {
        let rejected: ReturnType<typeof clock>
        let clockError: { error: unknown } | undefined
        try {
          rejected = clock()
        } catch (error) {
          clockError = { error }
        }
        owner.ownerState.ownerEpoch++
        owner.cancelTicket()
        hold = rejected ? { mono: rejected.mono + 60000, wall: rejected.wall + 60000 } : { mono: Infinity, wall: Number.MAX_SAFE_INTEGER }
        try {
          if (clockError) throw clockError.error
          if (!rejected || !isJsonObject(baseline.sync)) throw new TypeError("Join recovery clock unavailable")
          const finalizing = clock()
          if (!finalizing) throw new TypeError("Join recovery clock unavailable")
          hold.wall = Math.max(hold.wall, finalizing.wall + 60000)
          const held = recoveryHistory(baseline.sync, { kind: "held", notBefore: hold.wall }, { value: error })
          const write = await setJoinStage(owner.joinDeps, "debt", baseline, { sync: held })
          if (write.kind !== "resolved" && write.kind !== "rejected") {
            joinOutcome(write)
            throw new TypeError("Join recovery persistence unconfirmed")
          }
          owner.ownerState.observedGate = isJsonObject(held.opaqueWrite) ? held.opaqueWrite.gate : undefined
        } catch (persistenceError) {
          owner.agreementBarrier()
          return { kind: "sync-set-failed", error, sent, recoveryPersistence: { error: persistenceError } }
        }
        return { kind: "sync-set-failed", error, sent }
      }
    }
    let confirmed: JsonObject, observed: JsonObject
    try {
      const current = await owner.ownerLocal.get(null),
        raw = await readJoinSync()
      if (!isJsonObject(current) || !sameSyncJson(baseline, current) || !valid(current) || owner.ownerDisposed()) return { kind: "unconfirmed", sent, cause: { kind: "authority" } }
      if (!isJsonObject(raw)) return { kind: "unconfirmed", sent, cause: { kind: "readback" } }
      confirmed = current
      observed = raw
    } catch (error) {
      owner.agreementBarrier()
      return { kind: "unconfirmed", sent, cause: { kind: "read-failed", error } }
    }
    const post = projectJoinDebt(debt, observed)
    if (post.kind !== "planned" || post.items.length || !sameSyncJson(expectedRemote, observed)) {
      owner.agreementBarrier()
      return { kind: "unconfirmed", sent, cause: { kind: "readback" } }
    }
    if (!isJsonObject(confirmed.sync)) return { kind: "unavailable" }
    const all = debt.selectedDocuments.map(x => ({ key: x.key, name: documentKey(x.key), gen: String(x.document.gen), document: x.document }))
    const acknowledged = repairedHistory(confirmed.sync, all) ?? confirmed.sync
    const next = { ...recoveryHistory(acknowledged, null), status: "ok" }
    const write = await setJoinStage(owner.joinDeps, "acknowledge", confirmed, { sync: next })
    if (write.kind !== "resolved" && write.kind !== "rejected") {
      joinOutcome(write)
      return write.kind === "failed"
        ? { kind: "acknowledgement-failed", error: "write" in write ? write.write.error : write.error, source: { kind: "set", sent, repairs: [] } }
        : { kind: "unconfirmed", sent, cause: { kind: "readback" } }
    }
    mutations.push({ stage: "acknowledge", write })
    const retired = await retireJoin(owner.joinDeps, { ...confirmed, sync: next })
    if (retired.kind !== "resolved" && retired.kind !== "rejected") {
      joinOutcome(retired)
      if (retired.kind === "failed") return { kind: "reconciliation-held", result: retired }
      owner.agreementBarrier()
      return { kind: "unconfirmed", sent, cause: { kind: "readback" } }
    }
    mutations.push({ stage: "retire", write: retired })
    owner.ownerState.observedGate = undefined
    hold = undefined
    if (!owner.ownerAccess.protocolHeld && !owner.ownerDisposed()) owner.ownerState.initialization = "ok"
    const checkpoint = readSyncJoinCheckpoint(confirmed[pendingSyncJoinKey])
    const observations = checkpoint.kind === "valid" && checkpoint.checkpoint.v === 2 ? { mutations } : {}
    return sent.length ? { kind: "pushed", sent, repaired: [], ...observations } : { kind: "reconciled", repaired: all, ...observations }
  }
  async function readJoinSync() {
    const raw = await owner.ownerSync.get()
    if (!isJsonObject(raw)) {
      owner.ownerState.joinRemoteRevision++
      return raw
    }
    const records = snapshot(raw)
    if (owner.ownerState.observedJoinRemote && !sameSyncJson(owner.ownerState.observedJoinRemote, records)) owner.ownerState.joinRemoteRevision++
    owner.ownerState.observedJoinRemote = snapshot(records)
    return records
  }
  function joinOutcome<T extends SyncJoinResult>(result: T): T {
    if (result.kind === "unconfirmed") owner.agreementBarrier()
    return result
  }
  function publishJoinCompletion(effect: AcceptedJoinEffect, result: Extract<SyncJoinResult, { kind: "committed" }>) {
    if (owner.ownerDisposed() || owner.ownerAccess.protocolHeld) return
    if (!owner.ownerAccess.protocolHeld && !owner.ownerDisposed()) owner.ownerState.initialization = "ok"
    if (effect.kind === "cancel") return
    if (effect.documents.some(x => x.key.kind === "settings" && (x.before.kind === "absent" || !sameSyncJson(x.before.value, x.after))))
      owner.ownerEmit({ kind: "settings-changed", source: "sync" }, false)
    const setupAccounts = new Set(effect.removedAccounts)
    for (const acct of effect.removedAccounts) {
      owner.invalidateAccountSession(acct)
      owner.emitView({ kind: "account-removed", source: "sync", acct })
    }
    for (const member of effect.documents) {
      const before = member.before.kind === "present" ? member.before.value : undefined
      if (member.key.kind === "setup" && (member.before.kind === "absent" || !sameSyncJson(member.before.value, member.after))) setupAccounts.add(member.key.acct)
      if (owner.ownerCommands.receive.sameDocumentValue(member.key, before, member.after)) continue
      if (member.key.kind === "settings") owner.emitView({ kind: "settings-changed", source: "sync" })
      else if (member.key.kind === "setup") {
        if (!effect.removedAccounts.includes(member.key.acct)) owner.emitView({ kind: "setup-changed", source: "sync", acct: member.key.acct })
      } else if (!effect.removedAccounts.includes(member.key.acct)) owner.emitView({ kind: "filter-changed", source: "sync", acct: member.key.acct, playlist: member.key.playlist })
    }
    for (const acct of setupAccounts) owner.ownerEmit({ kind: "setup-changed", source: "sync", acct }, false)
    if (effect.kind !== "reconcile") return
    const changed = effect.documents.filter(x => x.before.kind === "absent" || !sameSyncJson(x.before.value, x.after))
    const adopted = changed
      .filter(x => effect.basis.remoteDocuments.some(y => documentKey(y.key) === documentKey(x.key) && sameSyncJson(y.document, x.after)))
      .map(x => ({ key: x.key, name: documentKey(x.key), gen: String(x.after.gen), document: x.after }))
    owner.ownerDeps.onSyncResult({
      kind: "reconciliation",
      adopted,
      reverted: changed.filter(x => x.before.kind === "present").map(x => x.key),
      replication: result.replication,
      mutations: result.mutations
    })
  }
  return { flushClock: clock, ingress, flushAdmitted: admitted, flushAttempt: attempt, signalJoinHistory, readJoinSync, joinOutcome, publishJoinCompletion }
}
