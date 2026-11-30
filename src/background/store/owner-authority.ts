import { readInterimInstallationHistory, retainedInstallationDifference, type RetainedInstallationV3 } from "./interim-installation"
import { pendingSyncJoinKey, readSyncJoinCheckpoint } from "./sync-join-persistence"
import { agreementOrigin, detachAgreement, freezeAgreement } from "./consent-agreement"
import { isJsonValue, type JsonObject } from "../../shared/contracts/json"
import { sameSyncJson } from "./sync-write-admission"
import type { Snapshot } from "../../shared/model/settings-view"
import {
  coversArchivedSource,
  archiveConsent,
  archiveFor,
  currentAuthorityAnchor,
  type CanonicalAuthorityRead,
  type CanonicalAuthorityReview,
  type CanonicalAuthorityResult,
  type CanonicalAuthorityUnavailable,
  type CanonicalAuthorityStage,
  type CanonicalAuthorityWrite
} from "./interim-canonical-authority"
import { LEGACY_DELETE_KEYS } from "./legacy"
import { interimConversionKey, isInterimCanonicalKey, isInterimSourceKey, type RetainedAgreementV2, type RetainedInterim, type InterimPersistenceSnapshot } from "./interim-persistence"
import { pendingAccountRemovalKey } from "./account-removal-record"
import {
  recoveryRetained,
  recoveryHistory as readRecoveryHistory,
  archiveRetained,
  retainedRecoveryDifference,
  type RetainedRecoveryV4,
  type RetainedCanonicalAuthorityV5,
  type AuthorityAnchorV5,
  type RetainedArchiveV5
} from "./interim-recovery-record"
import { readRetainedCheckpoint } from "./interim-checkpoint"
import type { UiOrigin, LocalFilterWriter } from "./local-filter-writer"
import { isJsonObject, authority, snapshot, type Owner } from "./owner-coordinator"

type AuthorityObservation = {
  readonly kind: "authority-observation"
  readonly records: JsonObject
  readonly retained: InterimPersistenceSnapshot
  readonly anchor: AuthorityAnchorV5
  readonly stage:
    | { readonly kind: "archive"; readonly archive: RetainedArchiveV5 }
    | { readonly kind: "accepted"; readonly handoffId: string; readonly sourceEpoch: string }
    | { readonly kind: "canonical" }
}
type AuthorityCapture = { readonly origin: JsonObject; readonly observation: AuthorityObservation; readonly revision: number; readonly sourceEpoch: string; consumed: boolean }

/** Retained canonical authority: observing, releasing and resuming it, and the capabilities it holds. */
export function createOwnerAuthority(owner: Owner) {
  const { ownerStartup: startup } = owner

  function retainedOriginal(checkpoint: Snapshot<RetainedInterim | RetainedAgreementV2 | RetainedInstallationV3 | RetainedRecoveryV4 | RetainedCanonicalAuthorityV5>) {
    return checkpoint.v === 5 ? archiveRetained(checkpoint.archive) : recoveryRetained(checkpoint)
  }
  const ownedCapabilities: { release(): Promise<void> }[] = []
  async function releaseCapabilities() {
    const controller = owner.ownerState.retainedController
    owner.ownerState.retainedController = undefined
    if (owner.ownerState.canonicalOwner.kind === "active") owner.ownerState.canonicalOwner = { kind: "lost" }
    const owned = ownedCapabilities.splice(0)
    if (controller) await controller.capability.release()
    for (const capability of owned) await capability.release()
  }
  const authorityReviews = new WeakMap<CanonicalAuthorityReview, AuthorityCapture>()
  const authorityUnavailable = (reason: CanonicalAuthorityUnavailable["reason"]): CanonicalAuthorityUnavailable => ({ kind: "unavailable", reason })
  function authorityBlocked(): CanonicalAuthorityUnavailable | undefined {
    if (owner.ownerAccess.protocolHeld) return { kind: "unavailable", reason: "consent-held" }
    if (owner.ownerDisposed()) return authorityUnavailable("disposed")
    if (owner.ownerState.claimConfirmation === "unconfirmed") return authorityUnavailable("uncertain")
    if (owner.ownerAccess.joinHeld || owner.ownerState.initialization === "pending-join") return authorityUnavailable("pending-join")
    if (owner.ownerState.initialization === "newer-layout") return authorityUnavailable("newer-layout")
    if (!startup || owner.ownerState.initialization === "pending") return authorityUnavailable("startup")
    if (owner.ownerState.interimResult?.kind === "newer-checkpoint") return authorityUnavailable("newer-version")
    if (owner.ownerState.interimResult?.kind === "stale") return authorityUnavailable("stale")
    if (owner.ownerState.initialization !== "interim-held" || !owner.ownerState.interimResult || !("checkpoint" in owner.ownerState.interimResult)) return authorityUnavailable("retention")
  }
  function authorityOrigin(origin: UiOrigin): Extract<CanonicalAuthorityRead, { kind: "refused" }> | undefined {
    if (!agreementOrigin(origin)) return { kind: "refused", reason: "invalid" }
    if (origin.incognito) return { kind: "refused", reason: "private" }
  }
  async function observeAuthority(): Promise<AuthorityObservation | CanonicalAuthorityUnavailable> {
    const stopped = authorityBlocked()
    if (stopped) return stopped
    if (!startup) return authorityUnavailable("startup")
    const records = await owner.ownerLocal.get(null),
      raw = await startup.readInterimSnapshot()
    const after = authorityBlocked()
    if (after) return after
    if (!isJsonObject(records) || !isJsonValue(raw)) return authorityUnavailable("inventory")
    const retained = detachAgreement(raw)
    const selected = (keep: (key: string) => boolean) => Object.fromEntries(Object.entries(records).filter(([key]) => keep(key)))
    const present = Object.hasOwn(records, interimConversionKey) ? { kind: "present", value: records[interimConversionKey] } : { kind: "absent" }
    if (
      !owner.agreementSame(selected(isInterimSourceKey), retained.source) ||
      !owner.agreementSame(selected(isInterimCanonicalKey), retained.canonical) ||
      !owner.agreementSame(present, retained.checkpoint)
    )
      return authorityUnavailable("stale")
    if (Object.hasOwn(records, pendingAccountRemovalKey)) return authorityUnavailable("pending-removal")
    const join = readSyncJoinCheckpoint(records[pendingSyncJoinKey])
    if (join.kind !== "absent" && !(join.kind === "valid" && join.checkpoint.phase === "off")) return authorityUnavailable("pending-join")
    const read = readRetainedCheckpoint(records[interimConversionKey])
    let stage: AuthorityObservation["stage"], archive: RetainedArchiveV5 | undefined
    if (read.kind === "newer-version") return authorityUnavailable("newer-version")
    if (read.kind === "valid") return authorityUnavailable("installation-required")
    if (read.kind === "agreement") return authorityUnavailable(read.checkpoint.agreement.kind === "accepted" ? "pending-agreement" : "installation-required")
    if (read.kind === "installation") {
      if (read.checkpoint.installation.kind !== "installed") return authorityUnavailable("pending-installation")
      const history = readInterimInstallationHistory(records)
      if (history.kind !== "history") return authorityUnavailable("history")
      if (retainedInstallationDifference({ checkpoint: read.checkpoint, current: retained, history: history.history })) return authorityUnavailable("stale")
      archive = archiveFor(records[interimConversionKey])
    } else if (read.kind === "recovery") {
      if (read.checkpoint.pending.kind !== "none") return authorityUnavailable("pending-recovery")
      if (read.checkpoint.basis.checkpoint.v !== 3) return authorityUnavailable("installation-required")
      const history = readRecoveryHistory(records)
      if (!history || retainedRecoveryDifference({ checkpoint: read.checkpoint, current: retained, history })) return authorityUnavailable("stale")
      archive = archiveFor(records[interimConversionKey])
    } else if (read.kind === "authority") {
      if (!coversArchivedSource(records, read.checkpoint)) return authorityUnavailable("stale")
      const archived: unknown = detachAgreement<unknown>(read.checkpoint.archive)
      archive = archived as RetainedArchiveV5
    } else return authorityUnavailable("retention")
    if (!archive) return authorityUnavailable("retention")
    const frozenArchive = freezeAgreement(archive),
      original = archiveRetained(frozenArchive)
    if (!owner.agreementSame(original.historicalAuthorization, retained.historicalAuthorization) || !owner.agreementSame(original.priorCredentialPresence, retained.priorCredentialPresence))
      return authorityUnavailable("stale")
    if (LEGACY_DELETE_KEYS.some(key => Object.hasOwn(records, key) && !Object.hasOwn(original.source, key))) return authorityUnavailable("inventory")
    const ready = authority(records)
    if (ready.kind !== "ready") return authorityUnavailable(ready.reason === "newer-layout" || ready.reason === "sync-writer-required" ? ready.reason : "retention")
    if (ready.device.syncOn) return authorityUnavailable("sync-writer-required")
    if (!owner.agreementSame(ready.device.consent, archiveConsent(frozenArchive))) return authorityUnavailable("retention")
    const anchor = currentAuthorityAnchor(records)
    if (!anchor) return authorityUnavailable("history")
    if (read.kind === "authority") {
      if (read.checkpoint.handoff.kind === "canonical") stage = { kind: "canonical" }
      else if (!owner.agreementSame(anchor, read.checkpoint.handoff.anchor)) return authorityUnavailable("stale")
      else stage = { kind: "accepted", handoffId: read.checkpoint.handoff.handoffId, sourceEpoch: read.checkpoint.handoff.sourceEpoch }
    } else stage = { kind: "archive", archive }
    return authorityBlocked() ?? { kind: "authority-observation", records, retained, anchor, stage }
  }
  async function stableAuthority(): Promise<AuthorityObservation | CanonicalAuthorityUnavailable> {
    const first = await observeAuthority(),
      revision = owner.ownerState.agreementRevision
    if (first.kind !== "authority-observation") return first
    const second = await observeAuthority()
    if (second.kind !== "authority-observation") return second
    return revision !== owner.ownerState.agreementRevision || !owner.agreementSame(first, second) ? authorityUnavailable("stale") : second
  }
  async function abandonController() {
    const controller = owner.ownerState.retainedController
    owner.ownerState.retainedController = undefined
    if (controller) await controller.capability.release()
  }
  async function authoritySet(stage: "accept" | "record", baseline: JsonObject, items: JsonObject): Promise<CanonicalAuthorityWrite | Exclude<CanonicalAuthorityResult, { kind: "restart-required" }>> {
    const preflight = await stableAuthority()
    if (preflight.kind !== "authority-observation") return preflight
    if (!sameSyncJson(baseline, preflight.records)) return authorityUnavailable("stale")
    const controller = owner.ownerState.retainedController
    if (!controller || (await controller.capability.assertCurrent()) !== "current") return authorityUnavailable("controller")
    const stopped = authorityBlocked()
    if (stopped) return stopped
    let write: CanonicalAuthorityWrite = { kind: "resolved" }
    try {
      await owner.ownerLocal.set(snapshot(items))
    } catch (error) {
      write = { kind: "rejected", error }
    }
    const unconfirmed = (cause: Extract<CanonicalAuthorityResult, { kind: "unconfirmed" }>["cause"]): Extract<CanonicalAuthorityResult, { kind: "unconfirmed" }> => {
      owner.agreementBarrier()
      return { kind: "unconfirmed", stage, write, cause }
    }
    let observed: Readonly<Record<string, unknown>>
    try {
      observed = await owner.ownerLocal.get(null)
      if (!startup) throw new TypeError("Authority handoff requires retained startup")
      const host = await startup.readInterimSnapshot(),
        original = retainedOriginal(
          owner.ownerState.interimResult && "checkpoint" in owner.ownerState.interimResult
            ? owner.ownerState.interimResult.checkpoint
            : (() => {
                throw new TypeError("Missing retained checkpoint")
              })()
        )
      if (
        !isJsonObject(observed) ||
        !isJsonValue(host) ||
        !owner.agreementSame(Object.fromEntries(Object.entries(observed).filter(([key]) => isInterimSourceKey(key))), host.source) ||
        !owner.agreementSame(Object.fromEntries(Object.entries(observed).filter(([key]) => isInterimCanonicalKey(key))), host.canonical) ||
        !owner.agreementSame(Object.hasOwn(observed, interimConversionKey) ? { kind: "present", value: observed[interimConversionKey] } : { kind: "absent" }, host.checkpoint) ||
        !owner.agreementSame(original.historicalAuthorization, host.historicalAuthorization) ||
        !owner.agreementSame(original.priorCredentialPresence, host.priorCredentialPresence)
      )
        return unconfirmed({ kind: "readback" })
    } catch (error) {
      return unconfirmed({ kind: "read-failed", error })
    }
    if (owner.ownerDisposed()) return unconfirmed({ kind: "stopped" })
    if (owner.ownerState.retainedController !== controller || (await controller.capability.assertCurrent()) !== "current") return unconfirmed({ kind: "authority" })
    if (owner.ownerDisposed()) return unconfirmed({ kind: "stopped" })
    try {
      if (!owner.agreementSame(observed, await owner.ownerStorage.get(null))) return unconfirmed({ kind: "readback" })
    } catch (error) {
      return unconfirmed({ kind: "read-failed", error })
    }
    if (owner.ownerDisposed()) return unconfirmed({ kind: "stopped" })
    if (isJsonObject(observed) && sameSyncJson({ ...baseline, ...items }, observed)) {
      const read = readRetainedCheckpoint(observed[interimConversionKey])
      if (read.kind !== "authority") return unconfirmed({ kind: "readback" })
      owner.ownerState.interimResult =
        read.checkpoint.handoff.kind === "accepted" ? { kind: "pending-authority", checkpoint: read.checkpoint } : { kind: "canonical-authority", checkpoint: read.checkpoint, owner: "required" }
      return write
    }
    if (write.kind === "rejected" && isJsonObject(observed) && sameSyncJson(baseline, observed)) return { kind: "failed", stage, write }
    return unconfirmed({ kind: "readback" })
  }
  async function finishAuthority(baseline: JsonObject, mutations: { stage: CanonicalAuthorityStage; write: CanonicalAuthorityWrite }[]): Promise<CanonicalAuthorityResult> {
    const current = await stableAuthority()
    if (current.kind !== "authority-observation") return current
    if (current.stage.kind !== "accepted" || !sameSyncJson(current.records, baseline)) return authorityUnavailable("stale")
    const { handoffId, sourceEpoch } = current.stage,
      host = owner.ownerDeps.canonicalAuthority,
      controller = owner.ownerState.retainedController
    if (host?.kind !== "fixture") return authorityUnavailable("authority-host")
    if (!controller || controller.handoffId !== handoffId || controller.sourceEpoch !== sourceEpoch || (await controller.capability.assertCurrent()) !== "current")
      return authorityUnavailable("controller")
    const revision = owner.ownerState.agreementRevision
    let write: CanonicalAuthorityWrite = { kind: "resolved" },
      retired: Awaited<ReturnType<typeof host.retire>> | undefined
    if (owner.ownerDisposed() || owner.ownerAccess.protocolHeld) return authorityUnavailable(owner.ownerDisposed() ? "disposed" : "consent-held")
    try {
      retired = await host.retire({ handoffId, sourceEpoch })
    } catch (error) {
      write = { kind: "rejected", error }
    }
    const unconfirmed = (cause: Extract<CanonicalAuthorityResult, { kind: "unconfirmed" }>["cause"]): Extract<CanonicalAuthorityResult, { kind: "unconfirmed" }> => {
      owner.agreementBarrier()
      return { kind: "unconfirmed", stage: "retire", write, cause }
    }
    if (owner.ownerDisposed()) return unconfirmed({ kind: "stopped" })
    let after: AuthorityObservation | CanonicalAuthorityUnavailable
    try {
      after = await stableAuthority()
    } catch (error) {
      return unconfirmed({ kind: "read-failed", error })
    }
    if (owner.ownerDisposed()) return unconfirmed({ kind: "stopped" })
    if (after.kind !== "authority-observation" || revision !== owner.ownerState.agreementRevision || !owner.agreementSame(after, current)) return unconfirmed({ kind: "readback" })
    if (owner.ownerState.retainedController !== controller || (await controller.capability.assertCurrent()) !== "current") return unconfirmed({ kind: "authority" })
    if (write.kind === "rejected") return { kind: "failed", stage: "retire", write }
    const receipt = { kind: "fixture-producers-retired", handoffId, sourceEpoch }
    if (retired?.kind !== "retired" || !owner.agreementSame(retired.receipt, receipt)) return unconfirmed({ kind: "authority" })
    mutations.push({ stage: "retire", write })
    const accepted = owner.agreementJson(baseline[interimConversionKey])
    const recorded = { ...accepted, handoff: { ...owner.agreementJson(accepted.handoff), kind: "canonical", retirement: receipt } }
    if (!isJsonObject(recorded) || readRetainedCheckpoint(recorded).kind !== "authority") return authorityUnavailable("retention")
    const recordWrite = await authoritySet("record", baseline, { [interimConversionKey]: recorded })
    if (recordWrite.kind !== "resolved" && recordWrite.kind !== "rejected") return recordWrite
    mutations.push({ stage: "record", write: recordWrite })
    return { kind: "restart-required", activation: "held", mutations }
  }
  function readCanonicalAuthority(origin: UiOrigin): Promise<CanonicalAuthorityRead> {
    const refused = authorityOrigin(origin)
    if (refused) return Promise.resolve(refused)
    const caller = snapshot(origin)
    return owner.ownerEnqueue<CanonicalAuthorityRead>(async (): Promise<CanonicalAuthorityRead> => {
      if (owner.ownerState.canonicalOwner.kind === "active" && !owner.ownerDisposed() && owner.ownerState.claimConfirmation !== "unconfirmed") {
        if (!(await owner.canonicalCurrent(await owner.ownerStorage.get(null)))) return authorityUnavailable("stale")
        return { kind: "canonical", recovery: "retained-inactive" }
      }
      try {
        const current = await stableAuthority()
        if (current.kind !== "authority-observation") return current
        if (current.stage.kind === "canonical") return { kind: "canonical", recovery: "retained-inactive" }
        if (current.stage.kind === "accepted") return { kind: "pending", action: "resume-retained-authority", activation: "held" }
        const host = owner.ownerDeps.canonicalAuthority,
          revision = owner.ownerState.agreementRevision
        if (host?.kind !== "fixture") return authorityUnavailable("authority-host")
        const blocked = authorityBlocked()
        if (blocked) return blocked
        const epoch = await host.observeSource({ source: owner.agreementJson(current.retained.source) })
        if (epoch.kind !== "source-epoch" || typeof epoch.sourceEpoch !== "string" || !epoch.sourceEpoch.trim()) return authorityUnavailable("authority-host")
        const after = await stableAuthority()
        if (after.kind !== "authority-observation") return after
        if (revision !== owner.ownerState.agreementRevision || !owner.agreementSame(after, current)) return authorityUnavailable("stale")
        const review: CanonicalAuthorityReview = Object.freeze({ kind: "canonical-authority-review" })
        authorityReviews.set(review, { origin: caller, observation: after, revision: owner.ownerState.agreementRevision, sourceEpoch: epoch.sourceEpoch, consumed: false })
        const inventory: unknown = freezeAgreement<unknown>(after.anchor.canonical)
        return { kind: "review", review, canonical: inventory as Snapshot<JsonObject>, recovery: "retained-inactive", activation: "held" }
      } catch {
        return authorityUnavailable("stale")
      }
    })
  }
  function releaseRetainedAuthority(origin: UiOrigin, review: CanonicalAuthorityReview): Promise<CanonicalAuthorityResult> {
    const refused = authorityOrigin(origin)
    if (refused) return Promise.resolve(refused)
    const caller = snapshot(origin),
      captured = authorityReviews.get(review)
    if (!captured || !sameSyncJson(caller, captured.origin)) return Promise.resolve(authorityUnavailable("stale"))
    return owner.ownerEnqueue(async () => {
      try {
        const blocked = authorityBlocked()
        if (blocked) return blocked
        if (captured.consumed || captured.revision !== owner.ownerState.agreementRevision) return authorityUnavailable("stale")
        const current = await stableAuthority()
        if (current.kind !== "authority-observation") return current
        if (current.stage.kind !== "archive" || captured.revision !== owner.ownerState.agreementRevision || !owner.agreementSame(current, captured.observation)) return authorityUnavailable("stale")
        captured.consumed = true
        const host = owner.ownerDeps.canonicalAuthority
        if (host?.kind !== "fixture") return authorityUnavailable("authority-host")
        if (owner.ownerState.retainedController) return authorityUnavailable("controller")
        const stopped = authorityBlocked()
        if (stopped) return stopped
        const began = await host.begin({ kind: "new", sourceEpoch: captured.sourceEpoch })
        if (began.kind !== "controller") return authorityUnavailable("controller")
        owner.ownerState.retainedController = { handoffId: began.handoffId, sourceEpoch: began.sourceEpoch, capability: began.capability }
        if (owner.ownerDisposed()) return authorityUnavailable("disposed")
        if (began.sourceEpoch !== captured.sourceEpoch || typeof began.handoffId !== "string" || !began.handoffId.trim()) {
          await abandonController()
          return authorityUnavailable("controller")
        }
        const checked = await stableAuthority()
        if (checked.kind !== "authority-observation" || captured.revision !== owner.ownerState.agreementRevision || !owner.agreementSame(checked, captured.observation)) {
          await abandonController()
          return checked.kind === "authority-observation" ? authorityUnavailable("stale") : checked
        }
        if ((await began.capability.assertCurrent()) !== "current") {
          await abandonController()
          return authorityUnavailable("controller")
        }
        const accepted = {
          v: 5,
          kind: "retained-interim",
          archive: owner.agreementJson(current.stage.archive),
          handoff: { kind: "accepted", handoffId: began.handoffId, sourceEpoch: began.sourceEpoch, anchor: owner.agreementJson(current.anchor) },
          resolutions: [],
          pending: { kind: "none" }
        }
        if (!isJsonObject(accepted) || readRetainedCheckpoint(accepted).kind !== "authority") {
          await abandonController()
          return authorityUnavailable("retention")
        }
        const write = await authoritySet("accept", current.records, { [interimConversionKey]: accepted })
        if (write.kind !== "resolved" && write.kind !== "rejected") {
          if (write.kind !== "unconfirmed") await abandonController()
          return write
        }
        return await finishAuthority({ ...current.records, [interimConversionKey]: accepted }, [{ stage: "accept", write }])
      } catch (error) {
        return { kind: "failed", stage: "before-set", error }
      }
    })
  }
  function resumeRetainedAuthority(origin: UiOrigin): Promise<CanonicalAuthorityResult> {
    const refused = authorityOrigin(origin)
    if (refused) return Promise.resolve(refused)
    return owner.ownerEnqueue(async () => {
      try {
        const current = await stableAuthority()
        if (current.kind !== "authority-observation") return current
        if (current.stage.kind !== "accepted") return authorityUnavailable(current.stage.kind === "canonical" ? "stale" : "retention")
        const { handoffId, sourceEpoch } = current.stage,
          host = owner.ownerDeps.canonicalAuthority
        if (host?.kind !== "fixture") return authorityUnavailable("authority-host")
        if (!owner.ownerState.retainedController) {
          const stopped = authorityBlocked()
          if (stopped) return stopped
          const began = await host.begin({ kind: "resume", sourceEpoch, handoffId })
          if (began.kind !== "controller") return authorityUnavailable("controller")
          owner.ownerState.retainedController = { handoffId: began.handoffId, sourceEpoch: began.sourceEpoch, capability: began.capability }
        }
        if (owner.ownerState.retainedController.handoffId !== handoffId || owner.ownerState.retainedController.sourceEpoch !== sourceEpoch) return authorityUnavailable("controller")
        return await finishAuthority(current.records, [])
      } catch (error) {
        return { kind: "failed", stage: "before-set", error }
      }
    })
  }
  const writer: Pick<LocalFilterWriter, "readCanonicalAuthority" | "releaseRetainedAuthority" | "resumeRetainedAuthority"> = {
    readCanonicalAuthority,
    releaseRetainedAuthority,
    resumeRetainedAuthority
  }
  return { retainedOriginal, ownedCapabilities, releaseCapabilities, writer }
}
