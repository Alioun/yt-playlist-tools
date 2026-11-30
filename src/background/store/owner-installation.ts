import {
  deriveInterimInstallationEffect,
  readInterimInstallationHistory,
  type ConfirmedRetainedAgreementV2,
  type RetainedInstallationV3,
  type RetainedInstallationHistory,
  type InterimInstallationReview,
  type InterimInstallationStatus,
  type InterimInstallationResult,
  type InterimInstallationUnavailable,
  type InterimInstallationWrite,
  type InterimInstallationStage,
  type InterimInstallationEffect
} from "./interim-installation"
import { agreementOrigin, freezeAgreement } from "./consent-agreement"
import { isJsonValue, type JsonObject, isJsonObject } from "../../shared/contracts/json"
import { sameSyncJson } from "./sync-write-admission"
import type { Snapshot } from "../../shared/model/settings-view"
import { coversArchivedSource } from "./interim-canonical-authority"
import { interimConversionKey, isInterimCanonicalKey, isInterimSourceKey, type InterimPersistenceSnapshot } from "./interim-persistence"
import { readRetainedCheckpoint } from "./interim-checkpoint"
import { projectInterimNote, projectInterimInstallationNote, type InterimNoteRead } from "./interim-retention"
import type { UiOrigin, LocalFilterWriter } from "./local-filter-writer"
import { snapshot, type Owner } from "./owner-coordinator"

type InstallationObservation = {
  readonly kind: "installation-observation"
  readonly records: JsonObject
  readonly retained: InterimPersistenceSnapshot
  readonly checkpoint: Snapshot<ConfirmedRetainedAgreementV2 | RetainedInstallationV3>
  readonly agreed: Snapshot<ConfirmedRetainedAgreementV2>
  readonly history: RetainedInstallationHistory
  readonly effect: InterimInstallationEffect
}
type InstallationCapture = {
  readonly origin: JsonObject
  readonly observation: InstallationObservation
  readonly revision: number
  consumed: boolean
  terminal?: { readonly revision: number; readonly after: JsonObject }
}

/** Interim installation: reading, converting and resuming an interim installation, and the interim note. */
export function createOwnerInstallation(owner: Owner) {
  const { ownerStartup: startup } = owner
  const installationReviews = new WeakMap<InterimInstallationReview, InstallationCapture>()
  function installationUnavailable(): InterimInstallationUnavailable | undefined {
    if (owner.ownerAccess.protocolHeld) return { kind: "unavailable", reason: "consent-held" }
    if (owner.ownerDisposed()) return { kind: "unavailable", reason: "disposed" }
    if (owner.ownerAccess.protocolHeld) return { kind: "unavailable", reason: "consent-held" }
    if (owner.ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "stale" }
    if (owner.ownerAccess.joinHeld || owner.ownerState.initialization === "pending-join") return { kind: "unavailable", reason: "pending-join" }
    if (owner.ownerState.initialization === "newer-layout") return { kind: "unavailable", reason: "newer-layout" }
    if (owner.ownerState.initialization === "pending") return { kind: "unavailable", reason: "startup" }
    if (owner.ownerState.interimResult?.kind === "newer-checkpoint") return { kind: "unavailable", reason: "newer-version" }
    if (!startup || owner.ownerState.initialization !== "interim-held" || !owner.ownerState.interimResult || !("checkpoint" in owner.ownerState.interimResult))
      return { kind: "unavailable", reason: "retention" }
  }
  function installationOrigin(origin: UiOrigin): Extract<InterimInstallationResult, { kind: "refused" }> | undefined {
    if (!agreementOrigin(origin)) return { kind: "refused", reason: "invalid" }
    if (origin.incognito) return { kind: "refused", reason: "private" }
  }
  async function observeInstallation(): Promise<InstallationObservation | InterimInstallationUnavailable> {
    const stopped = installationUnavailable()
    if (stopped) return stopped
    const observed = await owner.ownerCommands.agreement.observeAgreement()
    if (observed.kind !== "observation") {
      const reason = observed.kind === "unavailable" ? observed.reason : "retention"
      switch (reason) {
        case "pending-removal":
        case "pending-join":
        case "disposed":
        case "stale":
        case "newer-layout":
          return { kind: "unavailable", reason }
        default:
          return { kind: "unavailable", reason: "retention" }
      }
    }
    if (!observed.retained) return { kind: "unavailable", reason: "retention" }
    const read = readRetainedCheckpoint(observed.records[interimConversionKey])
    if (read.kind === "newer-version") return { kind: "unavailable", reason: "newer-version" }
    if (read.kind === "valid") return { kind: "unavailable", reason: "agreement-required" }
    if (read.kind !== "agreement" && read.kind !== "installation") return { kind: "unavailable", reason: "retention" }
    if (read.kind === "agreement" && read.checkpoint.agreement.kind !== "confirmed") return { kind: "unavailable", reason: "pending-agreement" }
    const agreed: Snapshot<ConfirmedRetainedAgreementV2> =
      read.kind === "installation" ? read.checkpoint.agreed : { ...read.checkpoint, agreement: { ...read.checkpoint.agreement, kind: "confirmed" } }
    const derived = deriveInterimInstallationEffect(agreed)
    if (derived.kind !== "effect") return derived
    const history = readInterimInstallationHistory(observed.records)
    if (history.kind !== "history") return history
    return {
      kind: "installation-observation",
      records: observed.records,
      retained: observed.retained,
      checkpoint: read.kind === "installation" ? read.checkpoint : agreed,
      agreed,
      history: history.history,
      effect: derived.effect
    }
  }
  async function stableInstallation(): Promise<InstallationObservation | InterimInstallationUnavailable> {
    const first = await observeInstallation(),
      revision = owner.ownerState.agreementRevision
    if (first.kind !== "installation-observation") return first
    const second = await observeInstallation()
    if (second.kind !== "installation-observation") return second
    if (revision !== owner.ownerState.agreementRevision || !owner.agreementSame(first, second)) return { kind: "unavailable", reason: "stale" }
    return installationUnavailable() ?? second
  }
  async function readInterimInstallation(origin: UiOrigin): Promise<InterimInstallationStatus> {
    const blocked = installationUnavailable() ?? installationOrigin(origin)
    if (blocked) return blocked
    const caller = snapshot(origin)
    return owner.ownerEnqueue(async () => {
      const blocked = installationUnavailable()
      if (blocked) return blocked
      try {
        const current = await stableInstallation()
        const stopped = installationUnavailable()
        if (stopped) return stopped
        if (current.kind !== "installation-observation") return current
        if (current.checkpoint.v === 3)
          return current.checkpoint.installation.kind === "accepted"
            ? { kind: "pending", action: "resume-interim-installation", activation: "held" }
            : { kind: "installed", activation: "held", recovery: "retained" }
        const outcome = current.agreed.retained.outcome
        if (outcome.kind !== "inactive-proposal") return { kind: "unavailable", reason: "blocked-source" }
        const review: InterimInstallationReview = Object.freeze({ kind: "interim-installation-review" })
        installationReviews.set(review, { origin: caller, observation: current, revision: owner.ownerState.agreementRevision, consumed: false })
        return Object.freeze({
          kind: "review",
          review,
          documents: freezeAgreement(current.effect.documents.map(x => ({ kind: x.kind, path: x.path }))),
          caches: freezeAgreement(current.effect.caches.map(x => x.path)),
          note: outcome.note,
          consent: current.agreed.agreement.effect.consent,
          activation: "held"
        })
      } catch {
        return { kind: "unavailable", reason: "stale" }
      }
    })
  }
  async function installationSet(
    stage: InterimInstallationStage,
    baseline: JsonObject,
    items: JsonObject
  ): Promise<InterimInstallationWrite | Exclude<InterimInstallationResult, { kind: "committed" | "unchanged" }>> {
    const preflight = await stableInstallation()
    if (preflight.kind !== "installation-observation" || !sameSyncJson(baseline, preflight.records)) return { kind: "unavailable", reason: "stale" }
    const stopped = installationUnavailable()
    if (stopped) return stopped
    let write: InterimInstallationWrite = { kind: "resolved" }
    try {
      await owner.ownerLocal.set(snapshot(items))
    } catch (error) {
      write = { kind: "rejected", error }
    }
    let observed: Readonly<Record<string, unknown>>
    try {
      observed = await owner.ownerLocal.get(null)
      if (!startup) throw new TypeError("Installation requires retained startup")
      const host = await startup.readInterimSnapshot()
      const original = preflight.agreed.retained
      if (
        !isJsonObject(observed) ||
        !isJsonValue(host) ||
        !owner.agreementSame(Object.fromEntries(Object.entries(observed).filter(([key]) => isInterimSourceKey(key))), host.source) ||
        !owner.agreementSame(Object.fromEntries(Object.entries(observed).filter(([key]) => isInterimCanonicalKey(key))), host.canonical) ||
        !owner.agreementSame(Object.hasOwn(observed, interimConversionKey) ? { kind: "present", value: observed[interimConversionKey] } : { kind: "absent" }, host.checkpoint) ||
        !owner.agreementSame(original.historicalAuthorization, host.historicalAuthorization) ||
        !owner.agreementSame(original.priorCredentialPresence, host.priorCredentialPresence)
      ) {
        owner.agreementBarrier()
        return { kind: "unconfirmed", stage, write, cause: { kind: "readback" } }
      }
    } catch (error) {
      owner.agreementBarrier()
      return { kind: "unconfirmed", stage, write, cause: { kind: "read-failed", error } }
    }
    if (owner.ownerDisposed()) {
      owner.agreementBarrier()
      return { kind: "unconfirmed", stage, write, cause: { kind: "stopped" } }
    }
    if (isJsonObject(observed) && sameSyncJson({ ...baseline, ...items }, observed)) {
      const read = readRetainedCheckpoint(observed[interimConversionKey])
      if (read.kind !== "installation") {
        owner.agreementBarrier()
        return { kind: "unconfirmed", stage, write, cause: { kind: "readback" } }
      }
      owner.ownerState.interimResult = { kind: read.checkpoint.installation.kind === "accepted" ? "pending-installation" : "installed-interim", checkpoint: read.checkpoint }
      return write
    }
    if (write.kind === "rejected" && isJsonObject(observed) && sameSyncJson(baseline, observed)) return { kind: "failed", stage, write }
    owner.agreementBarrier()
    return { kind: "unconfirmed", stage, write, cause: { kind: "readback" } }
  }
  async function finishInstallation(current: InstallationObservation, mutations: { stage: InterimInstallationStage; write: InterimInstallationWrite }[]): Promise<InterimInstallationResult> {
    const stopped = installationUnavailable()
    if (stopped) return stopped
    const checkpoint = current.checkpoint
    if (checkpoint.v !== 3) return { kind: "unavailable", reason: "pending-installation" }
    if (checkpoint.installation.kind === "installed") return { kind: "unchanged", reason: "already-installed", activation: "held" }
    let baseline = current.records
    const items: JsonObject = Object.fromEntries([...current.effect.documents.map(x => [x.path, x.document]), ...current.effect.caches.map(x => [x.path, x.data])])
    if (current.effect.schema.kind === "set") items.schema = current.effect.schema.value
    if (Object.entries(items).some(([key, value]) => !Object.hasOwn(baseline, key) || !owner.agreementSame(baseline[key], value))) {
      const write = await installationSet("install", baseline, items)
      if (write.kind !== "resolved" && write.kind !== "rejected") return write
      mutations.push({ stage: "install", write })
      baseline = { ...baseline, ...items }
    } else {
      const checked = await stableInstallation()
      if (checked.kind !== "installation-observation" || !owner.agreementSame(checked.records, baseline)) return { kind: "unavailable", reason: "stale" }
    }
    const installed = { ...owner.agreementJson(checkpoint), installation: { kind: "installed", history: owner.agreementJson(checkpoint.installation.history) } }
    const write = await installationSet("confirm", baseline, { [interimConversionKey]: installed })
    if (write.kind !== "resolved" && write.kind !== "rejected") return write
    mutations.push({ stage: "confirm", write })
    if (owner.ownerDisposed()) {
      owner.agreementBarrier()
      return { kind: "unconfirmed", stage: "confirm", write, cause: { kind: "stopped" } }
    }
    return { kind: "committed", activation: "held", mutations }
  }
  function installInterimConversion(origin: UiOrigin, review: InterimInstallationReview): Promise<InterimInstallationResult> {
    const blocked = installationUnavailable() ?? installationOrigin(origin)
    if (blocked) return Promise.resolve(blocked)
    const caller = snapshot(origin),
      captured = installationReviews.get(review)
    if (!captured || !sameSyncJson(caller, captured.origin)) return Promise.resolve({ kind: "unavailable", reason: "stale" })
    return owner.ownerEnqueue(async () => {
      const blocked = installationUnavailable()
      if (blocked) return blocked
      try {
        const current = await stableInstallation()
        if (current.kind !== "installation-observation") return current
        if (captured.terminal)
          return captured.terminal.revision === owner.ownerState.agreementRevision && sameSyncJson(captured.terminal.after, current.records)
            ? { kind: "unchanged", reason: "already-installed", activation: "held" }
            : { kind: "unavailable", reason: "stale" }
        if (captured.consumed || captured.revision !== owner.ownerState.agreementRevision || !owner.agreementSame(current, captured.observation)) return { kind: "unavailable", reason: "stale" }
        if (current.checkpoint.v !== 2) return { kind: "unavailable", reason: "pending-installation" }
        const accepted: RetainedInstallationV3 = {
          v: 3,
          kind: "retained-interim",
          agreed: owner.agreementJson(current.agreed) as unknown as ConfirmedRetainedAgreementV2,
          installation: { kind: "accepted", history: current.history }
        }
        const read = readRetainedCheckpoint(accepted)
        if (read.kind !== "installation") return { kind: "unavailable", reason: "retention" }
        captured.consumed = true
        const write = await installationSet("accept", current.records, { [interimConversionKey]: owner.agreementJson(accepted) })
        if (write.kind !== "resolved" && write.kind !== "rejected") return write
        const next = await stableInstallation()
        if (next.kind !== "installation-observation") {
          owner.agreementBarrier()
          return { kind: "unconfirmed", stage: "accept", write, cause: { kind: owner.ownerDisposed() ? "stopped" : "readback" } }
        }
        const result = await finishInstallation(next, [{ stage: "accept", write }])
        if (result.kind === "committed") {
          if (owner.ownerDisposed()) {
            owner.agreementBarrier()
            return { kind: "unconfirmed", stage: "confirm", write: result.mutations.at(-1)?.write ?? { kind: "resolved" }, cause: { kind: "stopped" } }
          }
          const after = {
            ...next.records,
            ...Object.fromEntries(next.effect.documents.map(x => [x.path, x.document])),
            ...Object.fromEntries(next.effect.caches.map(x => [x.path, x.data])),
            ...(next.effect.schema.kind === "set" ? { schema: next.effect.schema.value } : {}),
            [interimConversionKey]: { ...owner.agreementJson(read.checkpoint), installation: { kind: "installed", history: owner.agreementJson(current.history) } }
          }
          captured.terminal = { revision: owner.ownerState.agreementRevision, after: owner.agreementJson(after) }
        }
        return result
      } catch (error) {
        return { kind: "failed", stage: "before-set", error }
      }
    })
  }
  function resumeInterimInstallation(origin: UiOrigin): Promise<InterimInstallationResult> {
    const blocked = installationUnavailable() ?? installationOrigin(origin)
    if (blocked) return Promise.resolve(blocked)
    return owner.ownerEnqueue(async () => {
      const blocked = installationUnavailable()
      if (blocked) return blocked
      try {
        const current = await stableInstallation()
        if (current.kind !== "installation-observation") return current
        return await finishInstallation(current, [])
      } catch (error) {
        return { kind: "failed", stage: "before-set", error }
      }
    })
  }
  const writer: Pick<LocalFilterWriter, "readInterimInstallation" | "installInterimConversion" | "resumeInterimInstallation" | "readInterimNote"> = {
    readInterimInstallation,
    installInterimConversion,
    resumeInterimInstallation,
    readInterimNote() {
      if (owner.ownerState.canonicalOwner.kind === "active" && owner.ownerState.initialization === "ok")
        return owner.ownerEnqueue(async () => {
          const full = await owner.ownerLocal.get(null)
          if (
            owner.ownerState.canonicalOwner.kind !== "active" ||
            owner.ownerDisposed() ||
            owner.ownerState.claimConfirmation === "unconfirmed" ||
            !startup ||
            !coversArchivedSource(full, owner.ownerState.canonicalOwner.checkpoint)
          )
            return { kind: "unavailable", reason: owner.ownerDisposed() ? "disposed" : "stale" }
          const current = await startup.readInterimSnapshot()
          if (!(await owner.canonicalCurrent(await owner.ownerStorage.get(null)))) return { kind: "unavailable", reason: "stale" }
          return projectInterimNote({ checkpoint: owner.ownerState.canonicalOwner.checkpoint, current })
        })
      const unavailable = (): InterimNoteRead | undefined =>
        owner.ownerDisposed()
          ? { kind: "unavailable", reason: "disposed" }
          : owner.ownerState.initialization !== "interim-held"
            ? { kind: "unavailable", reason: owner.ownerState.initialization === "pending" ? "startup" : "stale" }
            : owner.ownerState.claimConfirmation === "unconfirmed" ||
                !startup ||
                !owner.ownerState.interimResult ||
                owner.ownerState.interimResult.kind === "failed" ||
                owner.ownerState.interimResult.kind === "unconfirmed" ||
                owner.ownerState.interimResult.kind === "unrepresentable"
              ? { kind: "unavailable", reason: "stale" }
              : undefined
      const blocked = unavailable()
      if (blocked) return Promise.resolve(blocked)
      return owner.ownerEnqueue(async () => {
        const blocked = unavailable()
        if (blocked) return blocked
        if (!startup || !owner.ownerState.interimResult) return { kind: "unavailable", reason: "stale" }
        if (owner.ownerState.interimResult.kind === "invalid") return Object.freeze({ kind: "held", reason: "invalid" })
        if (owner.ownerState.interimResult.kind === "newer-checkpoint") return Object.freeze({ kind: "held", reason: "newer-version" })
        if (owner.ownerState.interimResult.kind === "stale")
          return owner.ownerState.interimResult.reason === "stopped" ? { kind: "unavailable", reason: "stale" } : Object.freeze({ kind: "held", reason: owner.ownerState.interimResult.reason })
        if (
          owner.ownerState.interimResult.kind === "pending-recovery" ||
          owner.ownerState.interimResult.kind === "confirmed-recovery" ||
          owner.ownerState.interimResult.kind === "pending-authority" ||
          owner.ownerState.interimResult.kind === "canonical-authority"
        )
          return { kind: "held", reason: "history" }
        if (owner.ownerState.interimResult.kind === "pending-installation" || owner.ownerState.interimResult.kind === "installed-interim") {
          try {
            const current = await stableInstallation()
            const stopped = unavailable()
            if (stopped) return stopped
            if (current.kind !== "installation-observation") return { kind: "unavailable", reason: "stale" }
            return projectInterimInstallationNote({ checkpoint: owner.ownerState.interimResult.checkpoint, current: current.retained, history: current.history })
          } catch {
            return { kind: "unavailable", reason: "stale" }
          }
        }
        if (owner.ownerState.interimResult.kind !== "retained-but-held" && owner.ownerState.interimResult.kind !== "retained-agreement" && owner.ownerState.interimResult.kind !== "pending-agreement")
          return { kind: "unavailable", reason: "stale" }
        const checkpoint = owner.ownerState.interimResult.checkpoint
        try {
          await owner.ownerLocal.get(null)
          const first = projectInterimNote({ checkpoint, current: await startup.readInterimSnapshot() })
          const stopped = unavailable()
          if (stopped) return stopped
          if (first.kind === "held") return first
          await owner.ownerLocal.get(null)
          const current = await startup.readInterimSnapshot()
          return unavailable() ?? projectInterimNote({ checkpoint, current })
        } catch {
          return { kind: "unavailable", reason: "stale" }
        }
      })
    }
  }
  return { writer }
}
