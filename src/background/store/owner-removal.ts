import type { AccountKey } from "../../shared/model"
import type { JsonObject } from "../../shared/contracts/json"
import { sameSyncJson } from "./sync-write-admission"
import { prepareAccountRemovalCapture, executeAccountRemoval, resumePendingAccountRemoval, type RemovalCapture, type RemovalConfirmation, type RemovalResult } from "./account-removal-execution"
import { parsePendingAccountRemoval, pendingAccountRemovalKey } from "./account-removal-record"
import { snapshot, type Owner } from "./owner-coordinator"
import type { LocalFilterWriter } from "./local-filter-writer"

/** Account removal: preparing and running a removal, and finishing one a stopped owner left pending. */
export function createOwnerRemoval(owner: Owner) {
  const confirmations = new WeakMap<RemovalConfirmation, { readonly origin: JsonObject; readonly capture: RemovalCapture }>()
  async function runAccountRemoval(capture: RemovalCapture, expectedRecords?: JsonObject): Promise<RemovalResult> {
    owner.cancelTicket()
    owner.invalidateAccountSession(capture.acct)
    const result = await executeAccountRemoval(owner.removalDependencies, capture, expectedRecords)
    let hasPending = false
    if (result.kind !== "committed" && result.kind !== "unchanged") {
      try {
        hasPending = Object.hasOwn(await owner.removalLocal.get([pendingAccountRemovalKey]), pendingAccountRemovalKey)
      } catch {
        hasPending = true
      }
    }
    if (hasPending || result.kind === "unconfirmed" || (result.kind === "failed" && result.stage !== "prepare")) {
      owner.ownerState.claimConfirmation = "unconfirmed"
      owner.deactivate("stopped")
    }

    return result
  }
  async function completePendingRemoval(): Promise<RemovalResult> {
    if (owner.ownerDisposed() || owner.ownerAccess.protocolHeld) return { kind: "unavailable", reason: owner.ownerAccess.protocolHeld ? "consent-held" : "disposed" }
    let result: RemovalResult, removed: AccountKey | undefined
    try {
      const records = await owner.removalLocal.get([pendingAccountRemovalKey])
      if (owner.ownerAccess.pending("import")) {
        const imported = await owner.resumeImportInLane()
        if (imported.kind !== "idle" && imported.kind !== "committed") return { kind: "unavailable", reason: "stale" }
      }
      const pending = parsePendingAccountRemoval(records[pendingAccountRemovalKey])
      if (pending) {
        removed = pending.record.acct
        owner.invalidateAccountSession(pending.record.acct)
      } else if (Object.hasOwn(records, pendingAccountRemovalKey)) owner.ownerState.sessionRevision++
      result = await resumePendingAccountRemoval(owner.removalDependencies)
    } catch (error) {
      result = { kind: "failed", stage: "prepare", error }
    }
    if (result.kind === "committed" && removed) owner.publishRemoval(removed, "local")
    if (result.kind === "committed" || result.kind === "unchanged") owner.ownerState.removalChecked = true
    else {
      owner.ownerState.claimConfirmation = "unconfirmed"
      owner.deactivate("stopped")
    }
    return result
  }
  function removalUnavailable(): Extract<RemovalResult, { kind: "unavailable" }> | undefined {
    if (owner.ownerAccess.pending("import")) return { kind: "unavailable", reason: "stale" }
    if (owner.ownerAccess.protocolHeld) return { kind: "unavailable", reason: "consent-held" }
    if (owner.ownerDisposed()) return { kind: "unavailable", reason: "disposed" }
    if (owner.ownerState.initialization !== "ok") return { kind: "unavailable", reason: owner.ownerState.initialization === "newer-layout" ? "newer-layout" : "startup" }
    if (owner.ownerState.claimConfirmation === "unconfirmed" || owner.ownerAccess.joinHeld) return { kind: "unavailable", reason: "stale" }
  }
  const writer: Pick<LocalFilterWriter, "prepareAccountRemoval" | "removeAccountSetup"> = {
    prepareAccountRemoval(origin, acct) {
      const blocked = removalUnavailable() ?? owner.removalOrigin(origin)
      if (blocked) return Promise.resolve(blocked)
      const caller = snapshot(origin)
      return owner.ownerEnqueue(async () => {
        const blocked = removalUnavailable()
        if (blocked) return blocked
        const pending = await completePendingRemoval()
        if (pending.kind !== "committed" && pending.kind !== "unchanged")
          return pending.kind === "failed" ? { kind: "failed", stage: "prepare", error: pending.error } : { kind: "unavailable", reason: "pending-removal" }
        const prepared = await prepareAccountRemovalCapture(owner.removalDependencies, acct)
        if (prepared.kind !== "captured") return prepared
        const confirmation: RemovalConfirmation = Object.freeze({ kind: "account-removal-confirmation" })
        confirmations.set(confirmation, { origin: caller, capture: prepared.capture })
        return { kind: "confirmation-required", confirmation, acct, label: prepared.capture.label, scope: Object.freeze({ ...prepared.capture.scope }) }
      })
    },
    removeAccountSetup(origin, confirmation) {
      const blocked = removalUnavailable() ?? owner.removalOrigin(origin)
      if (blocked) return Promise.resolve(blocked)
      const saved = confirmations.get(confirmation)
      if (!saved || !sameSyncJson(saved.origin, origin)) return Promise.resolve({ kind: "unavailable", reason: "stale" })
      confirmations.delete(confirmation)
      const arrivalEpoch = owner.ownerState.ownerEpoch
      const arrival = owner.ownerState.writerLifetime.kind === "active" ? owner.ownerCommands.flush.flushClock() : undefined
      return owner.ownerEnqueue(async () => {
        const blocked = removalUnavailable()
        if (blocked) return blocked
        const result = await runAccountRemoval(saved.capture)
        if (result.kind === "committed" && !owner.ownerDisposed()) {
          owner.publishRemoval(saved.capture.acct, "local")
          owner.ownerState.quietUntil = owner.ownerDeps.syncClock.now() + 2000
          if (owner.ownerState.writerLifetime.kind === "active")
            owner.ownerCommands.receive.armReceive(Math.max(owner.ownerState.quietUntil, owner.mutationPace.nextInvocation), arrival ? { kind: "edit", ...arrival, epoch: arrivalEpoch } : undefined)
        }
        return result
      })
    }
  }
  return { runAccountRemoval, completePendingRemoval, removalUnavailable, writer }
}
