import { STORAGE_SCHEMA_VERSION, decodeDevice, decodeSyncState, decodeSyncMeta } from "../../shared/model"
import { pendingSyncJoinKey, readSyncJoinCheckpoint, transitionSyncJoin, joinJson, joinStored, type SyncJoinCheckpoint, type JoinAgreementFacts } from "./sync-join-persistence"
import {
  readJoinLocal,
  readJoinRemote,
  classifySyncJoin,
  syncJoinDecision,
  prepareJoinEffect,
  joinUnavailable,
  finishJoinEffect,
  setJoinStage,
  type SyncJoinReview,
  type SyncJoinOperation,
  type SyncJoinPreparation,
  type SyncJoinResult,
  type SyncJoinStatus,
  type SyncJoinSide,
  type JoinRemote
} from "./sync-join-execution"
import { agreementOrigin, detachAgreement } from "./consent-agreement"
import type { JsonObject } from "../../shared/contracts/json"
import { sameSyncJson } from "./sync-write-admission"
import { pendingAccountRemovalKey } from "./account-removal-record"
import type { UiOrigin, LocalFilterWriter } from "./local-filter-writer"
import { snapshot, type Owner } from "./owner-coordinator"
import { isJsonObject } from "../../shared/contracts/json"

type JoinCapture = {
  readonly origin: JsonObject
  readonly local: JsonObject
  readonly remote: JoinRemote
  readonly revision: number
  readonly remoteRevision: number
  readonly classification: Extract<SyncJoinPreparation, { kind: "automatic" | "choice-required" }>["kind"]
  readonly agreementOnly: boolean
  consumed: boolean
  cancelled(): boolean
  cancel(): void
}

/** Sync join: beginning, applying, cancelling, reading and resuming a sync join. */
export function createOwnerJoin(owner: Owner) {
  const joinReviews = new WeakMap<SyncJoinReview, JoinCapture>()
  const joinPreparations = new Set<{ origin: JsonObject; cancel(): void }>()
  function cancelJoinPreparations() {
    for (const operation of [...joinPreparations]) operation.cancel()
  }
  function joinBlocked(allowPending = true) {
    if (owner.ownerAccess.protocolHeld) return joinUnavailable("consent-held")
    if (owner.ownerDisposed()) return joinUnavailable("disposed")
    if (owner.ownerState.claimConfirmation === "unconfirmed") return joinUnavailable("stale")
    if (owner.ownerState.initialization === "interim-held") return joinUnavailable("retention")
    if (owner.ownerState.initialization === "newer-layout") return joinUnavailable("newer-layout")
    if (owner.ownerState.initialization !== "ok" && !(allowPending && owner.ownerState.initialization === "pending-join")) return joinUnavailable("startup")
  }
  function beginJoin(origin: UiOrigin, agreementOnly: boolean): SyncJoinOperation {
    if (!agreementOrigin(origin)) return { result: Promise.resolve({ kind: "refused", reason: "invalid" }), cancel() {} }
    const caller = snapshot(origin),
      blocked = joinBlocked()
    if (blocked) return { result: Promise.resolve(blocked), cancel() {} }
    if (owner.ownerJoin.kind === "unavailable") return { result: Promise.resolve(joinUnavailable("join-host")), cancel() {} }
    let resolve!: (value: SyncJoinPreparation) => void
    const result = new Promise<SyncJoinPreparation>(done => {
      resolve = done
    })
    let done = false,
      cancelled = false,
      reading = false,
      again = false,
      deadline = false
    let empty: JoinRemote | undefined,
      cancelDeadline = () => {},
      unsubscribe = () => {}
    const operation = {
      origin: caller,
      cancel() {
        if (cancelled) return
        cancelled = true
        cancelDeadline()
        unsubscribe()
        joinPreparations.delete(operation)
        if (!done) {
          done = true
          resolve({ kind: "cancelled" })
        }
      }
    }
    joinPreparations.add(operation)
    function finish(value: SyncJoinPreparation) {
      if (done || cancelled) return
      done = true
      cancelDeadline()
      if (value.kind !== "automatic" && value.kind !== "choice-required") {
        unsubscribe()
        joinPreparations.delete(operation)
      }
      resolve(value)
    }
    async function publish(remote: JoinRemote) {
      if (cancelled || done) return
      const blocked = joinBlocked()
      if (blocked) {
        finish(blocked)
        return
      }
      const observedLocal = await owner.ownerLocal.get(null)
      const localRead = owner.retainedHold(observedLocal) ? joinUnavailable("retention") : readJoinLocal(observedLocal, agreementOnly)
      if (cancelled || done) return
      if (localRead.kind !== "local") {
        finish(localRead)
        return
      }
      const checkpoint = readSyncJoinCheckpoint(localRead.records[pendingSyncJoinKey])
      if (checkpoint.kind !== "absent" && !(checkpoint.kind === "valid" && (checkpoint.checkpoint.phase === "choice" || checkpoint.checkpoint.phase === "off"))) {
        finish(joinUnavailable("pending-join"))
        return
      }
      if (checkpoint.kind === "valid" && checkpoint.checkpoint.phase === "choice" && checkpoint.checkpoint.suspended.kind === "accepted") {
        finish(joinUnavailable("pending-join"))
        return
      }
      const classification = classifySyncJoin(localRead.records, remote)
      if (classification.kind === "unavailable") {
        finish(classification)
        return
      }
      const review: SyncJoinReview = Object.freeze({ kind: "sync-join-review" })
      joinReviews.set(review, {
        origin: caller,
        local: snapshot(localRead.records),
        remote: detachAgreement(remote),
        revision: owner.ownerState.agreementRevision,
        remoteRevision: owner.ownerState.joinRemoteRevision,
        classification: classification.kind,
        agreementOnly,
        consumed: false,
        cancelled: () => cancelled,
        cancel: operation.cancel
      })
      finish(classification.kind === "automatic" ? { ...classification, review } : { ...classification, review, defaultChoice: "use-synced" })
    }
    async function observe() {
      if (cancelled || done) return
      if (reading) {
        again = true
        return
      }
      reading = true
      try {
        const revision = owner.ownerState.joinRemoteRevision,
          raw = await owner.ownerCommands.flush.readJoinSync()
        if (cancelled || done) return
        const remote = readJoinRemote(raw)
        if (remote.kind !== "remote") {
          empty = undefined
          if (remote.kind !== "unavailable" || remote.reason !== "incomplete" || deadline) finish(remote)
          return
        }
        if (remote.target.kind !== "empty") empty = undefined
        if (remote.target.kind === "empty" && !deadline) empty = remote
        else if (revision === owner.ownerState.joinRemoteRevision || !again) await owner.ownerEnqueue(() => publish(remote))
      } catch (error) {
        finish({ kind: "failed", stage: "prepare", error })
      } finally {
        reading = false
        if (again && !cancelled && !done) {
          again = false
          void observe()
        }
      }
    }
    try {
      unsubscribe = owner.ownerSync.subscribe(() => {
        if (owner.ownerDisposed() || owner.ownerAccess.protocolHeld) return
        owner.ownerState.joinRemoteRevision++
        if (!done) void observe()
      })
      if (cancelled || owner.ownerDisposed() || owner.ownerAccess.protocolHeld) {
        unsubscribe()
        operation.cancel()
        return { result, cancel: operation.cancel }
      }
      cancelDeadline = owner.ownerDeps.syncClock.after(10000, () => {
        if (cancelled || done) return
        deadline = true
        if (reading || !empty) finish(joinUnavailable("incomplete"))
        else void owner.ownerEnqueue(() => publish(empty!))
      })
      if (cancelled || owner.ownerDisposed() || owner.ownerAccess.protocolHeld) {
        cancelDeadline()
        unsubscribe()
        operation.cancel()
      } else void observe()
    } catch (error) {
      finish({ kind: "failed", stage: "prepare", error })
    }
    return { result, cancel: operation.cancel }
  }
  async function validateJoinCapture(origin: JsonObject, review: SyncJoinReview, agreementOnly: boolean) {
    const capture = joinReviews.get(review)
    if (!capture || capture.consumed || capture.cancelled() || capture.agreementOnly !== agreementOnly || !owner.agreementSame(origin, capture.origin)) return
    const current = await owner.ownerLocal.get(null),
      remote = await owner.ownerCommands.flush.readJoinSync()
    if (
      joinBlocked() ||
      !isJsonObject(current) ||
      !isJsonObject(remote) ||
      capture.revision !== owner.ownerState.agreementRevision ||
      capture.remoteRevision !== owner.ownerState.joinRemoteRevision ||
      !sameSyncJson(capture.local, current) ||
      !sameSyncJson(capture.remote.records, remote)
    )
      return
    return capture
  }
  async function acceptJoin(capture: JoinCapture, side: SyncJoinSide | undefined, facts: JoinAgreementFacts, at: number): Promise<SyncJoinResult> {
    if (owner.ownerJoin.kind === "unavailable") return joinUnavailable("join-host")
    const classification = classifySyncJoin(capture.local, capture.remote)
    if (classification.kind === "unavailable") return classification
    const decision = syncJoinDecision(classification, side)
    if (!decision || capture.classification !== classification.kind) return joinUnavailable("stale")
    const prepared = prepareJoinEffect({ local: capture.local, remote: capture.remote, decision, agreement: facts, at, generation: owner.ownerDeps.generation })
    if (prepared.kind !== "prepared") return prepared
    const current = await owner.ownerLocal.get(null),
      remote = await owner.ownerCommands.flush.readJoinSync()
    if (
      !isJsonObject(current) ||
      !isJsonObject(remote) ||
      capture.revision !== owner.ownerState.agreementRevision ||
      capture.remoteRevision !== owner.ownerState.joinRemoteRevision ||
      !sameSyncJson(capture.local, current) ||
      !sameSyncJson(capture.remote.records, remote) ||
      joinBlocked()
    )
      return joinUnavailable("stale")
    capture.consumed = true
    capture.cancel()
    owner.cancelTicket()
    const accepted: SyncJoinCheckpoint & { phase: "accepted" } = { v: decision.kind === "same-history-no-edit" ? 2 : 1, kind: "sync-join", phase: "accepted", effect: prepared.effect }
    const old = Object.hasOwn(current, pendingSyncJoinKey) ? joinJson(current[pendingSyncJoinKey]) : undefined
    const record = transitionSyncJoin(old, accepted)
    const write = await setJoinStage(owner.joinDeps, "accept", current, { [pendingSyncJoinKey]: record })
    if (write.kind !== "resolved" && write.kind !== "rejected") return owner.ownerCommands.flush.joinOutcome(write)
    const result = await finishJoinEffect(owner.joinDeps, { ...current, [pendingSyncJoinKey]: record }, accepted, [{ stage: "accept", write }])
    if (result.kind === "committed") owner.ownerCommands.flush.publishJoinCompletion(prepared.effect, result)
    return owner.ownerCommands.flush.joinOutcome(result)
  }
  function applySyncJoin(
    origin: UiOrigin,
    input: { readonly kind: "automatic"; readonly review: SyncJoinReview } | { readonly kind: "choice"; readonly review: SyncJoinReview; readonly choice: SyncJoinSide }
  ): Promise<SyncJoinResult> {
    if (
      !agreementOrigin(origin) ||
      !input ||
      (input.kind !== "automatic" && input.kind !== "choice") ||
      (input.kind === "choice" && input.choice !== "use-synced" && input.choice !== "use-this-browser")
    )
      return Promise.resolve({ kind: "refused", reason: "invalid" })
    const caller = snapshot(origin),
      review = input.review,
      side = input.kind === "choice" ? input.choice : undefined
    let at: number
    try {
      at = owner.ownerDeps.now()
    } catch (error) {
      return Promise.resolve({ kind: "failed", stage: "prepare", error })
    }
    return owner.ownerEnqueue(async () => {
      const blocked = joinBlocked()
      if (blocked) return blocked
      try {
        const capture = await validateJoinCapture(caller, review, false)
        if (!capture || (side ? capture.classification !== "choice-required" : capture.classification !== "automatic")) return joinUnavailable("stale")
        return await acceptJoin(capture, side, { kind: "none" }, at)
      } catch (error) {
        return { kind: "failed", stage: "prepare", error }
      }
    })
  }
  function readSyncJoin(origin: UiOrigin): Promise<SyncJoinStatus> {
    if (!agreementOrigin(origin)) return Promise.resolve(joinUnavailable("stale"))
    return owner.ownerEnqueue(async () => {
      const blocked = joinBlocked()
      if (blocked) return blocked
      try {
        const raw = await owner.ownerLocal.get(null)
        if (owner.ownerDisposed()) return joinUnavailable("disposed")
        if (!isJsonObject(raw)) return joinUnavailable("inventory")
        if (typeof raw.schema === "number" && raw.schema > STORAGE_SCHEMA_VERSION) return joinUnavailable("newer-layout")
        if (raw.schema !== STORAGE_SCHEMA_VERSION) return joinUnavailable("startup")
        if (owner.retainedHold(raw)) return joinUnavailable("retention")
        if (Object.hasOwn(raw, pendingAccountRemovalKey)) return joinUnavailable("pending-removal")
        const read = readSyncJoinCheckpoint(raw[pendingSyncJoinKey])
        if (read.kind === "invalid" || read.kind === "newer-version") return joinUnavailable("pending-join")
        if (read.kind === "valid") {
          if (read.checkpoint.phase === "choice") return { kind: "waiting", action: "review-join" }
          if (read.checkpoint.phase === "accepted") return { kind: "pending", action: "resume-join" }
          if (read.checkpoint.phase === "outbound") return { kind: "joining" }
          return { kind: "off" }
        }
        const state = readJoinLocal(raw)
        if (state.kind !== "local") return state.kind === "refused" ? joinUnavailable("inventory") : state
        const device = decodeDevice(raw.device)
        if (!device.syncOn) return { kind: "off" }
        const history = decodeSyncState(raw.sync)
        return history.status === "ok" || history.status === "full" || history.status === "update-needed" ? { kind: "joined", status: history.status } : joinUnavailable("history")
      } catch {
        return joinUnavailable("inventory")
      }
    })
  }
  function resumeSyncJoin(origin: UiOrigin): Promise<SyncJoinResult> {
    if (!agreementOrigin(origin)) return Promise.resolve({ kind: "refused", reason: "invalid" })
    return owner.ownerEnqueue(async () => {
      const blocked = joinBlocked()
      if (blocked) return blocked
      try {
        const raw = await owner.ownerLocal.get(null)
        if (!isJsonObject(raw) || raw.schema !== STORAGE_SCHEMA_VERSION || owner.retainedHold(raw) || Object.hasOwn(raw, pendingAccountRemovalKey)) return joinUnavailable("inventory")
        const read = readSyncJoinCheckpoint(raw[pendingSyncJoinKey])
        if (read.kind !== "valid") return joinUnavailable("pending-join")
        const waiting = read.checkpoint.phase === "choice" && read.checkpoint.suspended.kind === "accepted" ? read.checkpoint : undefined
        const accepted =
          read.checkpoint.phase === "accepted"
            ? read.checkpoint
            : read.checkpoint.phase === "choice" && read.checkpoint.suspended.kind === "accepted"
              ? ({ v: read.checkpoint.v, kind: "sync-join", phase: "accepted", effect: read.checkpoint.suspended.effect } as const)
              : undefined
        if (!accepted) return joinUnavailable("pending-join")
        const effect = accepted.effect
        if (
          effect.kind === "join" &&
          effect.agreement.kind !== "none" &&
          (!owner.agreementCreation ||
            !owner.agreementSame(effect.agreement.context.platform, owner.agreementCreation.platform) ||
            !owner.agreementSame(effect.agreement.context.commands, owner.agreementCreation.commands))
        )
          return joinUnavailable("stale")
        const result = await finishJoinEffect(owner.joinDeps, raw, accepted, [], waiting)
        if ((result.kind === "committed" || result.kind === "cancelled") && !owner.ownerAccess.protocolHeld && !owner.ownerDisposed()) owner.ownerState.initialization = "ok"
        if (result.kind === "committed") owner.ownerCommands.flush.publishJoinCompletion(effect, result)
        return owner.ownerCommands.flush.joinOutcome(result)
      } catch (error) {
        return { kind: "failed", stage: "prepare", error }
      }
    })
  }
  function cancelSyncJoin(origin: UiOrigin): Promise<SyncJoinResult> {
    if (!agreementOrigin(origin)) return Promise.resolve({ kind: "refused", reason: "invalid" })
    const caller = snapshot(origin)
    for (const operation of [...joinPreparations]) if (sameSyncJson(operation.origin, caller)) operation.cancel()
    return owner.ownerEnqueue(async () => {
      const blocked = joinBlocked()
      if (blocked) return blocked
      try {
        let records = joinJson(await owner.ownerLocal.get(null)),
          read = readSyncJoinCheckpoint(records[pendingSyncJoinKey])
        // With no join under way, cancelling is SYNC-19's switch-off: a syncing browser stops and deletes nothing.
        const idle = read.kind === "absent" || (read.kind === "valid" && read.checkpoint.phase === "off")
        if (idle && !(isJsonObject(records.device) && decodeDevice(records.device).syncOn)) return { kind: "cancelled" }
        if (owner.retainedHold(records)) return joinUnavailable("retention")
        if (!idle && read.kind !== "valid") return joinUnavailable("pending-join")
        if (owner.ownerJoin.kind === "unavailable") return joinUnavailable("join-host")
        let unfinished: string | undefined
        const fixed =
          read.kind !== "valid"
            ? undefined
            : read.checkpoint.phase === "accepted"
              ? read.checkpoint
              : read.checkpoint.phase === "choice" && read.checkpoint.suspended.kind === "accepted"
                ? ({ v: read.checkpoint.v, kind: "sync-join", phase: "accepted", effect: read.checkpoint.suspended.effect } as const)
                : undefined
        if (fixed) {
          const result = await finishJoinEffect(owner.joinDeps, records, fixed)
          if (result.kind !== "committed") {
            if (result.kind === "cancelled" && !owner.ownerAccess.protocolHeld && !owner.ownerDisposed()) owner.ownerState.initialization = "ok"
            return owner.ownerCommands.flush.joinOutcome(result)
          }
          if (result.replication === "pending") unfinished = result.historyId
          owner.ownerCommands.flush.publishJoinCompletion(fixed.effect, result)
          records = joinJson(await owner.ownerLocal.get(null))
          read = readSyncJoinCheckpoint(records[pendingSyncJoinKey])
        }
        if (read.kind === "valid" && read.checkpoint.phase === "outbound") unfinished = decodeSyncMeta(read.checkpoint.debt.target.metadata).id
        if (read.kind === "valid" && read.checkpoint.phase === "choice" && read.checkpoint.suspended.kind === "outbound") unfinished = decodeSyncMeta(read.checkpoint.suspended.debt.target.metadata).id
        if (!isJsonObject(records.device) || !isJsonObject(records.sync)) return joinUnavailable("history")
        const effect = {
          kind: "cancel",
          unfinishedTarget: unfinished ? ({ kind: "present", id: unfinished } as const) : ({ kind: "none" } as const),
          device: { before: joinStored(records, "device"), after: { ...records.device, syncOn: false } },
          history: { before: joinStored(records, "sync"), after: { ...records.sync, status: "off", editedSinceOff: false } }
        } as const
        const checkpoint = { v: 1, kind: "sync-join", phase: "accepted", effect } as const
        const record = transitionSyncJoin(Object.hasOwn(records, pendingSyncJoinKey) ? joinJson(records[pendingSyncJoinKey]) : undefined, checkpoint)
        const write = await setJoinStage(owner.joinDeps, "accept", records, { [pendingSyncJoinKey]: record })
        if (write.kind !== "resolved" && write.kind !== "rejected") return owner.ownerCommands.flush.joinOutcome(write)
        owner.deactivate("inactive")
        const result = await finishJoinEffect(owner.joinDeps, { ...records, [pendingSyncJoinKey]: record }, checkpoint, [{ stage: "accept", write }])
        if (result.kind === "cancelled" && !owner.ownerAccess.protocolHeld && !owner.ownerDisposed()) owner.ownerState.initialization = "ok"
        return owner.ownerCommands.flush.joinOutcome(result)
      } catch (error) {
        return { kind: "failed", stage: "prepare", error }
      }
    })
  }
  const writer: Pick<LocalFilterWriter, "beginSyncJoin" | "applySyncJoin" | "cancelSyncJoin" | "readSyncJoin" | "resumeSyncJoin"> = {
    beginSyncJoin: origin => beginJoin(origin, false),
    applySyncJoin,
    cancelSyncJoin,
    readSyncJoin,
    resumeSyncJoin
  }
  return { cancelJoinPreparations, beginJoin, validateJoinCapture, acceptJoin, writer }
}
