import type { AccountKey } from "../../shared/model"
import type { JsonObject } from "../../shared/contracts/json"
import { sameSyncJson } from "./sync-write-admission"
import { prepareAccountRemovalCapture, executeAccountRemoval, resumePendingAccountRemoval, type RemovalCapture, type RemovalConfirmation, type RemovalResult } from "./account-removal-execution"
import { parsePendingAccountRemoval, pendingAccountRemovalKey } from "./account-removal-record"
import { snapshot, type Owner } from "./owner-coordinator"
import type { LocalFilterWriter } from "./local-filter-writer"

/** Account removal: preparing and running a removal, and finishing one a stopped owner left pending. */
export function createOwnerRemoval(owner: Owner) {
  const {
    deps,
    ownerState,
    commands,
    ownerAccess,
    removalLocal,
    invalidateAccountSession,
    mutationPace,
    removalDependencies,
    resumeImportInLane,
    publishRemoval,
    enqueue,
    cancelTicket,
    deactivate,
    disposed,
    removalOrigin
  } = owner
  const confirmations = new WeakMap<RemovalConfirmation, { readonly origin: JsonObject; readonly capture: RemovalCapture }>()
  async function runAccountRemoval(capture: RemovalCapture, expectedRecords?: JsonObject): Promise<RemovalResult> {
    cancelTicket()
    invalidateAccountSession(capture.acct)
    const result = await executeAccountRemoval(removalDependencies, capture, expectedRecords)
    let hasPending = false
    if (result.kind !== "committed" && result.kind !== "unchanged") {
      try {
        hasPending = Object.hasOwn(await removalLocal.get([pendingAccountRemovalKey]), pendingAccountRemovalKey)
      } catch {
        hasPending = true
      }
    }
    if (hasPending || result.kind === "unconfirmed" || (result.kind === "failed" && result.stage !== "prepare")) {
      ownerState.claimConfirmation = "unconfirmed"
      deactivate("stopped")
    }

    return result
  }
  async function completePendingRemoval(): Promise<RemovalResult> {
    if (disposed() || ownerAccess.protocolHeld) return { kind: "unavailable", reason: ownerAccess.protocolHeld ? "consent-held" : "disposed" }
    let result: RemovalResult, removed: AccountKey | undefined
    try {
      const records = await removalLocal.get([pendingAccountRemovalKey])
      if (ownerAccess.pending("import")) {
        const imported = await resumeImportInLane()
        if (imported.kind !== "idle" && imported.kind !== "committed") return { kind: "unavailable", reason: "stale" }
      }
      const pending = parsePendingAccountRemoval(records[pendingAccountRemovalKey])
      if (pending) {
        removed = pending.record.acct
        invalidateAccountSession(pending.record.acct)
      } else if (Object.hasOwn(records, pendingAccountRemovalKey)) ownerState.sessionRevision++
      result = await resumePendingAccountRemoval(removalDependencies)
    } catch (error) {
      result = { kind: "failed", stage: "prepare", error }
    }
    if (result.kind === "committed" && removed) publishRemoval(removed, "local")
    if (result.kind === "committed" || result.kind === "unchanged") ownerState.removalChecked = true
    else {
      ownerState.claimConfirmation = "unconfirmed"
      deactivate("stopped")
    }
    return result
  }
  function removalUnavailable(): Extract<RemovalResult, { kind: "unavailable" }> | undefined {
    if (ownerAccess.pending("import")) return { kind: "unavailable", reason: "stale" }
    if (ownerAccess.protocolHeld) return { kind: "unavailable", reason: "consent-held" }
    if (disposed()) return { kind: "unavailable", reason: "disposed" }
    if (ownerState.initialization !== "ok") return { kind: "unavailable", reason: ownerState.initialization === "newer-layout" ? "newer-layout" : "startup" }
    if (ownerState.claimConfirmation === "unconfirmed" || ownerAccess.joinHeld) return { kind: "unavailable", reason: "stale" }
  }
  const writer: Pick<LocalFilterWriter, "prepareAccountRemoval" | "removeAccountSetup"> = {
    prepareAccountRemoval(origin, acct) {
      const blocked = removalUnavailable() ?? removalOrigin(origin)
      if (blocked) return Promise.resolve(blocked)
      const caller = snapshot(origin)
      return enqueue(async () => {
        const blocked = removalUnavailable()
        if (blocked) return blocked
        const pending = await completePendingRemoval()
        if (pending.kind !== "committed" && pending.kind !== "unchanged")
          return pending.kind === "failed" ? { kind: "failed", stage: "prepare", error: pending.error } : { kind: "unavailable", reason: "pending-removal" }
        const prepared = await prepareAccountRemovalCapture(removalDependencies, acct)
        if (prepared.kind !== "captured") return prepared
        const confirmation: RemovalConfirmation = Object.freeze({ kind: "account-removal-confirmation" })
        confirmations.set(confirmation, { origin: caller, capture: prepared.capture })
        return { kind: "confirmation-required", confirmation, acct, label: prepared.capture.label, scope: Object.freeze({ ...prepared.capture.scope }) }
      })
    },
    removeAccountSetup(origin, confirmation) {
      const blocked = removalUnavailable() ?? removalOrigin(origin)
      if (blocked) return Promise.resolve(blocked)
      const saved = confirmations.get(confirmation)
      if (!saved || !sameSyncJson(saved.origin, origin)) return Promise.resolve({ kind: "unavailable", reason: "stale" })
      confirmations.delete(confirmation)
      const arrivalEpoch = ownerState.epoch
      const arrival = ownerState.lifetime.kind === "active" ? commands.flush.clock() : undefined
      return enqueue(async () => {
        const blocked = removalUnavailable()
        if (blocked) return blocked
        const result = await runAccountRemoval(saved.capture)
        if (result.kind === "committed" && !disposed()) {
          publishRemoval(saved.capture.acct, "local")
          ownerState.quietUntil = deps.syncClock.now() + 2000
          if (ownerState.lifetime.kind === "active")
            commands.receive.arm(Math.max(ownerState.quietUntil, mutationPace.nextInvocation), arrival ? { kind: "edit", ...arrival, epoch: arrivalEpoch } : undefined)
        }
        return result
      })
    }
  }
  return { runAccountRemoval, completePendingRemoval, removalUnavailable, writer }
}
