import { CONSENT_VERSION, STORAGE_SCHEMA_VERSION, documentKey, isAccountKey } from "../../shared/model"
import { executeLocalClaim } from "./local-claim-writer"
import { executeSetupDestination, executeSetupEdit } from "./setup-edit-execution"
import { autoAddFact, planAutoAddChoice } from "./auto-add-choice"
import { isAutoAddReadChange, isAutoAddChoiceChange, isAutoAddLifetime } from "../../shared/contracts/auto-add-choice"
import { parseSetupDestinationChange, readAccountSetup } from "./setup-edit"
import { projectClaimNotice, executeClaimNoticeAcknowledgement } from "./claim-notice"
import { isJsonObject, snapshot, authority, repairedHistory, type SyncEvent, type Owner } from "./owner-coordinator"
import type { SetupRead, LocalFilterWriter } from "./local-filter-writer"

/** Setup: the claim notice, the setup read, the auto-add choice, the setup destination and the claim. */
export function createOwnerSetup(owner: Owner) {
  const {
    deps,
    ownerState,
    commands,
    ownerAccess,
    sync,
    retainedHold,
    sessionRevisionView,
    autoAddCaptures,
    autoAddCurrent,
    mutationPace,
    publishRemoval,
    guardedLocal,
    enqueue,
    emit,
    deactivate,
    disposed,
    removalOrigin
  } = owner

  const writer: Pick<LocalFilterWriter, "readClaimNotice" | "acknowledgeClaimNotice" | "readSetup" | "readAutoAddChoice" | "changeAutoAddChoice" | "changeSetupDestination" | "claim"> = {
    readClaimNotice() {
      if (disposed()) return Promise.reject(new Error("Writer disposed"))
      const blocked = commands.accounts.noticeUnavailable()
      if (blocked) return Promise.resolve(blocked)
      return enqueue(async () => {
        const blocked = commands.accounts.noticeUnavailable()
        if (blocked) return blocked
        const records = await guardedLocal.get(null)
        const stopped = commands.accounts.noticeUnavailable()
        return stopped ?? projectClaimNotice({ records })
      })
    },
    acknowledgeClaimNotice(origin, expected) {
      if (disposed()) return Promise.reject(new Error("Writer disposed"))
      const blocked = commands.accounts.noticeUnavailable()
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
      return enqueue(async () => {
        const blocked = commands.accounts.noticeUnavailable()
        if (blocked) return blocked
        const result = await executeClaimNoticeAcknowledgement({ local: guardedLocal, expected: compare.notice, isStopped: () => commands.accounts.noticeUnavailable() !== undefined })
        if (result.kind === "unconfirmed") {
          ownerState.claimConfirmation = "unconfirmed"
          deactivate("stopped")
        }
        return result
      })
    },
    readSetup(acct) {
      const unavailable = (): SetupRead | undefined =>
        disposed()
          ? { kind: "unavailable", reason: "disposed" }
          : ownerState.initialization !== "ok"
            ? { kind: "unavailable", reason: ownerAccess.protocolHeld ? "consent-held" : ownerState.initialization === "newer-layout" ? "newer-layout" : "startup" }
            : ownerState.claimConfirmation === "unconfirmed"
              ? { kind: "unavailable", reason: "stale" }
              : undefined
      const blocked = unavailable()
      if (blocked) return Promise.resolve(blocked)
      if (!isAccountKey(acct)) return Promise.resolve({ kind: "invalid" })
      return enqueue(async () => {
        const blocked = unavailable()
        if (blocked) return blocked
        const records = await guardedLocal.get(["schema", "doc:settings", documentKey({ kind: "setup", acct })])
        const stale = unavailable()
        if (stale) return stale
        if (typeof records.schema === "number" && Number.isSafeInteger(records.schema) && records.schema > STORAGE_SCHEMA_VERSION) return { kind: "unavailable", reason: "newer-layout" }
        if (records.schema !== STORAGE_SCHEMA_VERSION) return { kind: "unavailable", reason: "startup" }
        return readAccountSetup(records, acct)
      })
    },
    readAutoAddChoice(origin, request) {
      const refused = removalOrigin(origin)
      if (refused) return Promise.resolve({ kind: "refused", reason: refused.result.refused })
      if (commands.accounts.setupUnavailable()) return Promise.resolve({ kind: "refused", reason: "unavailable" })
      if (!isAutoAddReadChange(request)) return Promise.resolve({ kind: "refused", reason: "invalid" })
      const requested = { ...request },
        caller = snapshot(origin)
      return enqueue(async () => {
        if (commands.accounts.setupUnavailable()) return { kind: "refused", reason: "unavailable" }
        try {
          const records = await guardedLocal.get(null)
          if (commands.accounts.setupUnavailable() || authority(records).kind !== "ready") return { kind: "refused", reason: "unavailable" }
          const read = readAccountSetup(records, requested.acct)
          if (read.kind !== "value") return { kind: "refused", reason: read.kind === "newer-version" ? "update-needed" : "invalid" }
          const lifetime = crypto.randomUUID()
          if (!isAutoAddLifetime(lifetime)) return { kind: "refused", reason: "unavailable" }
          autoAddCaptures.set(lifetime, { origin: caller, acct: requested.acct, playlist: requested.playlist, revision: sessionRevisionView() })
          if (autoAddCaptures.size > 256) {
            const oldest = autoAddCaptures.keys().next()
            if (!oldest.done) autoAddCaptures.delete(oldest.value)
          }
          return { kind: "value", acct: requested.acct, playlist: requested.playlist, lifetime, fact: autoAddFact(read.view, requested.playlist) }
        } catch {
          return { kind: "refused", reason: "rejected" }
        }
      })
    },
    changeAutoAddChoice(origin, change) {
      const refused = removalOrigin(origin)
      if (refused) return Promise.resolve(refused)
      const blocked = commands.accounts.setupUnavailable()
      if (blocked) return Promise.resolve(blocked)
      if (!isAutoAddChoiceChange(change)) return Promise.resolve({ kind: "result", result: { refused: "invalid" } })
      const requested = { ...change, edit: { ...change.edit } },
        caller = { ...origin }
      return enqueue(async () => {
        const blocked = commands.accounts.setupUnavailable()
        if (blocked) return blocked
        if (!autoAddCurrent(caller, requested)) return { kind: "stale", reason: "setup" }
        const result = await executeSetupEdit(
          {
            local: guardedLocal,
            sync: sync,
            authority: records => (retainedHold(records) ? { kind: "unavailable", reason: "startup" } : authority(records)),
            repairHistory: repairedHistory,
            disposed,
            now: deps.now,
            generation: deps.generation,
            remove: commands.removal.runAccountRemoval
          },
          requested.acct,
          records => (autoAddCurrent(caller, requested) ? planAutoAddChoice(records, requested) : { kind: "stale", reason: "setup" })
        )
        if (result.kind === "unconfirmed" || (result.kind === "failed" && result.stage === "set")) {
          ownerState.claimConfirmation = "unconfirmed"
          deactivate("stopped")
        }
        if (result.kind === "committed") {
          if (result.view.kind === "none") publishRemoval(requested.acct, "local")
          else emit({ kind: "setup-changed", source: "local", acct: requested.acct })
          ownerState.quietUntil = deps.syncClock.now() + 2000
          if (ownerState.lifetime.kind === "active") {
            const arrival = commands.flush.clock()
            const event: SyncEvent | undefined = arrival ? { kind: "edit", ...arrival, epoch: ownerState.epoch } : undefined
            commands.receive.arm(Math.max(ownerState.quietUntil, mutationPace.nextInvocation), event)
          }
        }
        if (result.kind !== "unchanged") return result
        try {
          const records = await guardedLocal.get(null)
          if (!isJsonObject(records) || commands.accounts.setupUnavailable() || authority(records).kind !== "ready" || !autoAddCurrent(caller, requested))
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
      if (disposed()) return Promise.resolve({ kind: "unavailable", reason: "disposed" })
      const refused = removalOrigin(origin)
      if (refused) return Promise.resolve(refused)
      const blocked = commands.accounts.setupUnavailable()
      if (blocked) return Promise.resolve(blocked)
      const requested = parseSetupDestinationChange(change)
      if (!requested) return Promise.resolve({ kind: "result", result: { refused: "invalid" } })
      const arrivalEpoch = ownerState.epoch
      const arrival = ownerState.lifetime.kind === "active" ? commands.flush.clock() : undefined
      return enqueue(async () => {
        const blocked = commands.accounts.setupUnavailable()
        if (blocked) return blocked
        const result = await executeSetupDestination(
          {
            local: guardedLocal,
            sync: sync,
            authority: records => (retainedHold(records) ? { kind: "unavailable", reason: "startup" } : authority(records)),
            repairHistory: repairedHistory,
            disposed,
            now: deps.now,
            generation: deps.generation,
            remove: commands.removal.runAccountRemoval
          },
          requested
        )
        if (result.kind === "unconfirmed" || (result.kind === "failed" && result.stage === "set")) {
          ownerState.claimConfirmation = "unconfirmed"
          deactivate("stopped")
        }
        if (result.kind === "committed") {
          if (result.view.kind === "none") publishRemoval(requested.acct, "local")
          else emit({ kind: "setup-changed", source: "local", acct: requested.acct })
          ownerState.quietUntil = deps.syncClock.now() + 2000
          if (ownerState.lifetime.kind === "active") {
            const event: SyncEvent | undefined = arrival ? { kind: "edit", ...arrival, epoch: arrivalEpoch } : undefined
            commands.receive.arm(Math.max(ownerState.quietUntil, mutationPace.nextInvocation), event)
          }
        }
        return result
      })
    },
    claim() {
      if (ownerState.lifetime.kind === "disposed") return Promise.reject(new Error("Writer disposed"))
      if (ownerState.initialization !== "ok") return Promise.resolve({ kind: "unavailable", reason: "startup" })
      if (ownerState.claimConfirmation === "unconfirmed") return Promise.resolve({ kind: "unavailable", reason: "stale" })
      return enqueue(async () => {
        if (ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "stale" }
        if (deps.claim.kind === "unavailable") return { kind: "unavailable", reason: "authority" }
        const result = await executeLocalClaim({ local: guardedLocal, host: deps.claim, now: deps.now, generation: deps.generation })
        if (result.kind === "unconfirmed") {
          ownerState.claimConfirmation = "unconfirmed"
          deactivate("stopped")
        }
        return result
      })
    }
  }
  return { writer }
}
