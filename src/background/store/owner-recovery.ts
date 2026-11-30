import { parseDocumentKey } from "../../shared/model"
import { createInterimRecoveryExecution } from "./interim-recovery-execution"
import { agreementOrigin, detachAgreement } from "./consent-agreement"
import { isJsonValue } from "../../shared/contracts/json"
import type { RecoveryUnavailable } from "./interim-recovery-record"
import { repairedHistory, isJsonObject, type Owner } from "./owner-coordinator"
import type { LocalFilterWriter } from "./local-filter-writer"

/** Interim recovery: reading held interim items, restoring playlists and replacing filters from them. */
export function createOwnerRecovery(owner: Owner) {
  const { ownerStartup: startup } = owner

  const retainedRecovery = createInterimRecoveryExecution({
    local: owner.ownerLocal,
    sync: owner.ownerSync,
    startup,
    host: owner.ownerDeps.recovery ?? { kind: "unavailable" },
    now: owner.ownerDeps.now,
    generation: owner.ownerDeps.generation,
    revision: () => owner.ownerState.agreementRevision,
    checkpoint: () =>
      owner.ownerState.canonicalOwner.kind === "active"
        ? owner.ownerState.canonicalOwner.checkpoint
        : owner.ownerState.interimResult && "checkpoint" in owner.ownerState.interimResult
          ? owner.ownerState.interimResult.checkpoint
          : undefined,
    repairHistory: repairedHistory,
    barrier: owner.agreementBarrier,
    save(checkpoint) {
      if (checkpoint.v === 5) {
        owner.ownerState.interimResult = { kind: "canonical-authority", checkpoint, owner: "required" }
      } else owner.ownerState.interimResult = { kind: checkpoint.pending.kind === "none" ? "confirmed-recovery" : "pending-recovery", checkpoint }
    },
    blocked(): RecoveryUnavailable | undefined {
      if (owner.ownerAccess.protocolHeld) return { kind: "unavailable", reason: "consent-held" }
      if (owner.ownerDisposed()) return { kind: "unavailable", reason: "disposed" }
      if (owner.ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "stale" }
      if (owner.ownerAccess.joinHeld || owner.ownerState.initialization === "pending-join") return { kind: "unavailable", reason: "pending-join" }
      if (owner.ownerState.initialization === "newer-layout") return { kind: "unavailable", reason: "newer-layout" }
      if (!startup || owner.ownerState.initialization === "pending") return { kind: "unavailable", reason: "startup" }
      if (owner.ownerState.interimResult?.kind === "newer-checkpoint") return { kind: "unavailable", reason: "newer-version" }
      if (owner.ownerState.canonicalOwner.kind === "active" && owner.ownerState.initialization === "ok") return
      if (owner.ownerState.initialization !== "interim-held" || !owner.ownerState.interimResult || !("checkpoint" in owner.ownerState.interimResult))
        return { kind: "unavailable", reason: "retention" }
    }
  })
  function recoveryTask<T>(action: () => Promise<T>): Promise<T> {
    return owner.ownerEnqueue(async () => {
      owner.ownerAccess.enter("recovery")
      try {
        return await action()
      } finally {
        owner.ownerAccess.leave("recovery")
      }
    })
  }
  const writer: Pick<
    LocalFilterWriter,
    | "readInterimRecovery"
    | "discardInterimItem"
    | "prepareInterimPlaylistRestore"
    | "restoreInterimPlaylist"
    | "cancelInterimPlaylistRestore"
    | "resumeInterimPlaylistRestore"
    | "prepareInterimFilterReplacement"
    | "replaceInterimFilter"
    | "cancelInterimFilterReplacement"
    | "resumeInterimFilterReplacement"
  > = {
    readInterimRecovery: () => recoveryTask(() => retainedRecovery.read()),
    discardInterimItem(origin, input) {
      if (
        !agreementOrigin(origin) ||
        !input ||
        !isJsonObject(input.item) ||
        Object.keys(input.item).length !== 3 ||
        typeof input.item.captureId !== "string" ||
        typeof input.item.sourceKey !== "string" ||
        !Array.isArray(input.item.path) ||
        !input.item.path.every(part => typeof part === "string" || (typeof part === "number" && Number.isSafeInteger(part) && part >= 0))
      )
        return Promise.resolve({ kind: "refused", reason: "invalid" })
      const caller = detachAgreement(origin),
        requested = { capture: input.capture, item: detachAgreement(input.item) }
      return recoveryTask(() => retainedRecovery.discard(caller, requested))
    },
    prepareInterimPlaylistRestore(origin, input) {
      if (
        !agreementOrigin(origin) ||
        !input ||
        !isJsonObject(input.item) ||
        Object.keys(input.item).length !== 3 ||
        typeof input.item.captureId !== "string" ||
        typeof input.item.sourceKey !== "string" ||
        !Array.isArray(input.item.path) ||
        !input.item.path.every(part => typeof part === "string" || (typeof part === "number" && Number.isSafeInteger(part) && part >= 0))
      )
        return Promise.resolve({ kind: "refused", reason: "invalid" })
      const caller = detachAgreement(origin),
        requested = { capture: input.capture, item: detachAgreement(input.item) }
      return recoveryTask(() => retainedRecovery.preparePlaylist(caller, requested))
    },
    restoreInterimPlaylist(origin, input) {
      const captured = input && retainedRecovery.consumeChoice(input.choice)
      const key = input && typeof input.acct === "string" ? parseDocumentKey(`doc:setup:${input.acct}`) : undefined
      if (!agreementOrigin(origin) || key?.kind !== "setup") return Promise.resolve({ kind: "refused", reason: "invalid" })
      const caller = detachAgreement(origin),
        acct = key.acct
      return recoveryTask(() => retainedRecovery.restorePlaylist(caller, captured, acct))
    },
    cancelInterimPlaylistRestore: (_origin, choice) => retainedRecovery.cancelPlaylist(choice),
    resumeInterimPlaylistRestore(origin) {
      if (!agreementOrigin(origin)) return Promise.resolve({ kind: "refused", reason: "invalid" })
      const caller = detachAgreement(origin)
      return recoveryTask(() => retainedRecovery.resume(caller, "playlist-restore"))
    },
    prepareInterimFilterReplacement(origin, input) {
      if (!agreementOrigin(origin) || !input || !isJsonValue(input.item)) return Promise.resolve({ kind: "refused", reason: "invalid" })
      const caller = detachAgreement(origin),
        requested = { capture: input.capture, item: detachAgreement(input.item) }
      return recoveryTask(() => retainedRecovery.prepare(caller, requested))
    },
    replaceInterimFilter(origin, confirmation) {
      if (!agreementOrigin(origin)) return Promise.resolve({ kind: "refused", reason: "invalid" })
      const caller = detachAgreement(origin)
      return recoveryTask(() => retainedRecovery.replace(caller, confirmation))
    },
    cancelInterimFilterReplacement: (origin, confirmation) => retainedRecovery.cancel(origin, confirmation),
    resumeInterimFilterReplacement(origin) {
      if (!agreementOrigin(origin)) return Promise.resolve({ kind: "refused", reason: "invalid" })
      const caller = detachAgreement(origin)
      return recoveryTask(() => retainedRecovery.resume(caller))
    }
  }
  return { writer }
}
