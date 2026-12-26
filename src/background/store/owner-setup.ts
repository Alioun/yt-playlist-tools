import { CONSENT_VERSION, STORAGE_SCHEMA_VERSION, documentKey, isAccountKey } from "../../shared/model"
import { executeLocalClaim } from "./local-claim-writer"
import { executeSetupDestination, executeSetupEdit } from "./setup-edit-execution"
import { autoAddFact, planAutoAddChoice } from "./auto-add-choice"
import { isAutoAddReadChange, isAutoAddChoiceChange, isAutoAddLifetime } from "../../shared/contracts/auto-add-choice"
import { parseSetupDestinationChange, readAccountSetup } from "./setup-edit"
import { projectClaimNotice, executeClaimNoticeAcknowledgement } from "./claim-notice"
import { snapshot, authority, repairedHistory, type SyncEvent, type Owner } from "./owner-coordinator"
import type { SetupRead, LocalFilterWriter } from "./local-filter-writer"
import { isJsonObject } from "../../shared/contracts/json"

/** Setup: the claim notice, the setup read, the auto-add choice, the setup destination and the claim. */
export function createOwnerSetup(owner: Owner) {
  const writer: Pick<LocalFilterWriter, "readClaimNotice" | "acknowledgeClaimNotice" | "readSetup" | "readAutoAddChoice" | "changeAutoAddChoice" | "changeSetupDestination" | "claim"> = {
    readClaimNotice() {
      if (owner.ownerDisposed()) return Promise.reject(new Error("Writer disposed"))
      const blocked = owner.ownerCommands.accounts.noticeUnavailable()
      if (blocked) return Promise.resolve(blocked)
      return owner.ownerEnqueue(async () => {
        const blocked = owner.ownerCommands.accounts.noticeUnavailable()
        if (blocked) return blocked
        const records = await owner.guardedLocal.get(null)
        const stopped = owner.ownerCommands.accounts.noticeUnavailable()
        return stopped ?? projectClaimNotice({ records })
      })
    },
    acknowledgeClaimNotice(origin, expected) {
      if (owner.ownerDisposed()) return Promise.reject(new Error("Writer disposed"))
      const blocked = owner.ownerCommands.accounts.noticeUnavailable()
      if (blocked) return Promise.resolve(blocked)
      if (!isJsonObject(origin) || origin.kind !== "ui" || origin.incognito !== false || !Number.isSafeInteger(origin.windowId) || typeof origin.windowId !== "number" || origin.windowId < 0)
        return Promise.resolve({ kind: "refused", reason: "invalid" })
      const compare = projectClaimNotice({
        records: {
          schema: STORAGE_SCHEMA_VERSION,
          device: {
            id: "notice-comparison",
            consent: { v: CONSENT_VERSION, at: 0 },
            claimNotice: expected
          }
        }
      })
      if (compare.kind !== "pending") return Promise.resolve({ kind: "refused", reason: "invalid" })
      return owner.ownerEnqueue(async () => {
        const blocked = owner.ownerCommands.accounts.noticeUnavailable()
        if (blocked) return blocked
        const result = await executeClaimNoticeAcknowledgement({ local: owner.guardedLocal, expected: compare.notice, isStopped: () => owner.ownerCommands.accounts.noticeUnavailable() !== undefined })
        if (result.kind === "unconfirmed") {
          owner.ownerState.claimConfirmation = "unconfirmed"
          owner.deactivate("stopped")
        }
        return result
      })
    },
    readSetup(acct) {
      const unavailable = (): SetupRead | undefined =>
        owner.ownerDisposed()
          ? { kind: "unavailable", reason: "disposed" }
          : owner.ownerState.initialization !== "ok"
            ? { kind: "unavailable", reason: owner.ownerAccess.protocolHeld ? "consent-held" : owner.ownerState.initialization === "newer-layout" ? "newer-layout" : "startup" }
            : owner.ownerState.claimConfirmation === "unconfirmed"
              ? { kind: "unavailable", reason: "stale" }
              : undefined
      const blocked = unavailable()
      if (blocked) return Promise.resolve(blocked)
      if (!isAccountKey(acct)) return Promise.resolve({ kind: "invalid" })
      return owner.ownerEnqueue(async () => {
        const blocked = unavailable()
        if (blocked) return blocked
        const records = await owner.guardedLocal.get(["schema", "doc:settings", documentKey({ kind: "setup", acct })])
        const stale = unavailable()
        if (stale) return stale
        if (typeof records.schema === "number" && Number.isSafeInteger(records.schema) && records.schema > STORAGE_SCHEMA_VERSION) return { kind: "unavailable", reason: "newer-layout" }
        if (records.schema !== STORAGE_SCHEMA_VERSION) return { kind: "unavailable", reason: "startup" }
        return readAccountSetup(records, acct)
      })
    },
    readAutoAddChoice(origin, request) {
      const refused = owner.removalOrigin(origin)
      if (refused) return Promise.resolve({ kind: "refused", reason: refused.result.refused })
      if (owner.ownerCommands.accounts.setupUnavailable()) return Promise.resolve({ kind: "refused", reason: "unavailable" })
      if (!isAutoAddReadChange(request)) return Promise.resolve({ kind: "refused", reason: "invalid" })
      const requested = { ...request },
        caller = snapshot(origin)
      return owner.ownerEnqueue(async () => {
        if (owner.ownerCommands.accounts.setupUnavailable()) return { kind: "refused", reason: "unavailable" }
        try {
          const records = await owner.guardedLocal.get(null)
          if (owner.ownerCommands.accounts.setupUnavailable() || authority(records).kind !== "ready") return { kind: "refused", reason: "unavailable" }
          const read = readAccountSetup(records, requested.acct)
          if (read.kind !== "value") return { kind: "refused", reason: read.kind === "newer-version" ? "update-needed" : "invalid" }
          const lifetime = crypto.randomUUID()
          if (!isAutoAddLifetime(lifetime)) return { kind: "refused", reason: "unavailable" }
          owner.autoAddCaptures.set(lifetime, { origin: caller, acct: requested.acct, playlist: requested.playlist, revision: owner.sessionRevisionView() })
          if (owner.autoAddCaptures.size > 256) {
            const oldest = owner.autoAddCaptures.keys().next()
            if (!oldest.done) owner.autoAddCaptures.delete(oldest.value)
          }
          return { kind: "value", acct: requested.acct, playlist: requested.playlist, lifetime, fact: autoAddFact(read.view, requested.playlist) }
        } catch {
          return { kind: "refused", reason: "rejected" }
        }
      })
    },
    changeAutoAddChoice(origin, change) {
      const refused = owner.removalOrigin(origin)
      if (refused) return Promise.resolve(refused)
      const blocked = owner.ownerCommands.accounts.setupUnavailable()
      if (blocked) return Promise.resolve(blocked)
      if (!isAutoAddChoiceChange(change)) return Promise.resolve({ kind: "result", result: { refused: "invalid" } })
      const requested = { ...change, edit: { ...change.edit } },
        caller = { ...origin }
      return owner.ownerEnqueue(async () => {
        const blocked = owner.ownerCommands.accounts.setupUnavailable()
        if (blocked) return blocked
        if (!owner.autoAddCurrent(caller, requested)) return { kind: "stale", reason: "setup" }
        const result = await executeSetupEdit(
          {
            local: owner.guardedLocal,
            sync: owner.ownerSync,
            authority: records => (owner.retainedHold(records) ? { kind: "unavailable", reason: "startup" } : authority(records)),
            repairHistory: repairedHistory,
            disposed: owner.ownerDisposed,
            now: owner.ownerDeps.now,
            generation: owner.ownerDeps.generation,
            remove: owner.ownerCommands.removal.runAccountRemoval
          },
          requested.acct,
          records => (owner.autoAddCurrent(caller, requested) ? planAutoAddChoice(records, requested) : { kind: "stale", reason: "setup" })
        )
        if (result.kind === "unconfirmed" || (result.kind === "failed" && result.stage === "set")) {
          owner.ownerState.claimConfirmation = "unconfirmed"
          owner.deactivate("stopped")
        }
        if (result.kind === "committed") {
          if (result.view.kind === "none") owner.publishRemoval(requested.acct, "local")
          else owner.ownerEmit({ kind: "setup-changed", source: "local", acct: requested.acct })
          owner.ownerState.quietUntil = owner.ownerDeps.syncClock.now() + 2000
          if (owner.ownerState.writerLifetime.kind === "active") {
            const arrival = owner.ownerCommands.flush.flushClock()
            const event: SyncEvent | undefined = arrival ? { kind: "edit", ...arrival, epoch: owner.ownerState.ownerEpoch } : undefined
            owner.ownerCommands.receive.armReceive(Math.max(owner.ownerState.quietUntil, owner.mutationPace.nextInvocation), event)
          }
        }
        if (result.kind !== "unchanged") return result
        try {
          const records = await owner.guardedLocal.get(null)
          if (!isJsonObject(records) || owner.ownerCommands.accounts.setupUnavailable() || authority(records).kind !== "ready" || !owner.autoAddCurrent(caller, requested))
            return { kind: "unavailable", reason: "stale" }
          const plan = planAutoAddChoice(records, requested),
            read = readAccountSetup(records, requested.acct)
          return plan.kind === "unchanged" && read.kind === "value" ? { kind: "current", view: read.view } : { kind: "stale", reason: "destination" }
        } catch (error) {
          return { kind: "failed", stage: "before-set", error }
        }
      })
    },
    changeSetupDestination(origin, change) {
      if (owner.ownerDisposed()) return Promise.resolve({ kind: "unavailable", reason: "disposed" })
      const refused = owner.removalOrigin(origin)
      if (refused) return Promise.resolve(refused)
      const blocked = owner.ownerCommands.accounts.setupUnavailable()
      if (blocked) return Promise.resolve(blocked)
      const requested = parseSetupDestinationChange(change)
      if (!requested) return Promise.resolve({ kind: "result", result: { refused: "invalid" } })
      const arrivalEpoch = owner.ownerState.ownerEpoch
      const arrival = owner.ownerState.writerLifetime.kind === "active" ? owner.ownerCommands.flush.flushClock() : undefined
      return owner.ownerEnqueue(async () => {
        const blocked = owner.ownerCommands.accounts.setupUnavailable()
        if (blocked) return blocked
        const result = await executeSetupDestination(
          {
            local: owner.guardedLocal,
            sync: owner.ownerSync,
            authority: records => (owner.retainedHold(records) ? { kind: "unavailable", reason: "startup" } : authority(records)),
            repairHistory: repairedHistory,
            disposed: owner.ownerDisposed,
            now: owner.ownerDeps.now,
            generation: owner.ownerDeps.generation,
            remove: owner.ownerCommands.removal.runAccountRemoval
          },
          requested
        )
        if (result.kind === "unconfirmed" || (result.kind === "failed" && result.stage === "set")) {
          owner.ownerState.claimConfirmation = "unconfirmed"
          owner.deactivate("stopped")
        }
        if (result.kind === "committed") {
          if (result.view.kind === "none") owner.publishRemoval(requested.acct, "local")
          else owner.ownerEmit({ kind: "setup-changed", source: "local", acct: requested.acct })
          owner.ownerState.quietUntil = owner.ownerDeps.syncClock.now() + 2000
          if (owner.ownerState.writerLifetime.kind === "active") {
            const event: SyncEvent | undefined = arrival ? { kind: "edit", ...arrival, epoch: arrivalEpoch } : undefined
            owner.ownerCommands.receive.armReceive(Math.max(owner.ownerState.quietUntil, owner.mutationPace.nextInvocation), event)
          }
        }
        return result
      })
    },
    claim(host) {
      if (owner.ownerState.writerLifetime.kind === "disposed") return Promise.reject(new Error("Writer disposed"))
      if (owner.ownerState.initialization !== "ok") return Promise.resolve({ kind: "unavailable", reason: "startup" })
      if (owner.ownerState.claimConfirmation === "unconfirmed") return Promise.resolve({ kind: "unavailable", reason: "stale" })
      return owner.ownerEnqueue(async () => {
        if (owner.ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "stale" }
        const result = await executeLocalClaim({ local: owner.guardedLocal, host, now: owner.ownerDeps.now, generation: owner.ownerDeps.generation })
        if (result.kind === "unconfirmed") {
          owner.ownerState.claimConfirmation = "unconfirmed"
          owner.deactivate("stopped")
        }
        // The tab that said hello got its view before this claim.
        if (result.kind === "committed") owner.ownerEmit({ kind: "setup-changed", source: "local", acct: result.notice.acct })
        return result
      })
    }
  }
  return { writer }
}
