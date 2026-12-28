import { isJsonObject, isJsonValue, copyJson } from "../../shared/contracts/json"
import { sameJson } from "./sync-write-admission"
import {
  fact,
  isInterimSourceKey,
  isInterimCanonicalKey,
  readRetainedInterim,
  retainedAgreementDevice,
  interimConversionKey,
  hasInterimEvidence,
  conversionContext,
  inputFor,
  type RetainedInterim,
  type RetainedAgreementV2,
  type RetainedOutcome,
  type InterimPersistenceSnapshot,
  type AcceptedRetainedAgreementV2
} from "./interim-persistence"
import {
  readInterimInstallationHistory,
  retainedInstallationDifference,
  type RetainedInstallationV3,
  type RetainedInstallationHistory,
  type InterimInstallationDifference
} from "./interim-installation"
import { coversArchivedSource, currentAuthorityAnchor } from "./interim-canonical-authority"
import { isDataRecord, isRecord } from "../../shared/model/codec"
import { STORAGE_SCHEMA_VERSION } from "../../shared/model/documents"
import type { Device } from "../../shared/model/types"
import type { Snapshot } from "../../shared/model/settings-view"
import type { LocalWriteStorage } from "./local-filter-writer"
import { planInterimConversion, type InterimConversionContext } from "./interim-conversion"
import { recoveryHistory, archiveRetained, retainedRecoveryDifference, type RetainedRecoveryV4, type RetainedCanonicalAuthorityV5 } from "./interim-recovery-record"
import { readRetainedCheckpoint } from "./interim-checkpoint"

type WriteObservation = { readonly kind: "resolved" } | { readonly kind: "rejected"; readonly error: unknown }
export type InterimRetentionResult =
  | { readonly kind: "not-interim" }
  | { readonly kind: "newer-layout"; readonly version: number }
  | { readonly kind: "retained-but-held"; readonly checkpoint: Snapshot<RetainedInterim>; readonly observation: WriteObservation | { readonly kind: "existing" } }
  | { readonly kind: "retained-agreement" | "pending-agreement"; readonly checkpoint: Snapshot<RetainedAgreementV2> }
  | { readonly kind: "pending-installation" | "installed-interim"; readonly checkpoint: Snapshot<RetainedInstallationV3> }
  | { readonly kind: "pending-recovery" | "confirmed-recovery"; readonly checkpoint: Snapshot<RetainedRecoveryV4> }
  | { readonly kind: "pending-authority"; readonly checkpoint: Snapshot<RetainedCanonicalAuthorityV5> }
  | { readonly kind: "canonical-authority"; readonly checkpoint: Snapshot<RetainedCanonicalAuthorityV5>; readonly owner: "required" | "authority-host" | "controller" | "stale" }
  | { readonly kind: "invalid"; readonly reason: "snapshot" | "checkpoint" | "context" }
  | { readonly kind: "newer-checkpoint"; readonly version: number }
  | { readonly kind: "unrepresentable"; readonly reason: "source" | "canonical" }
  | { readonly kind: "stale"; readonly reason: "source" | "canonical" | "history" | "checkpoint" | "stopped" }
  | { readonly kind: "failed"; readonly stage: "snapshot" | "preflight"; readonly error: unknown }
  | { readonly kind: "failed"; readonly stage: "set"; readonly observation: Extract<WriteObservation, { kind: "rejected" }> }
  | { readonly kind: "unconfirmed"; readonly observation: WriteObservation; readonly cause: { readonly kind: "readback" | "stopped" } | { readonly kind: "read-failed"; readonly error: unknown } }
export type InterimNoteRead =
  | {
      readonly kind: "canonical-archive"
      readonly checkpoint: Snapshot<RetainedCanonicalAuthorityV5>
      readonly note: Snapshot<Extract<RetainedOutcome, { kind: "inactive-proposal" }>["note"]>
      readonly activation: "canonical"
      readonly recovery: "retained-inactive"
    }
  | {
      readonly kind: "pending-installation" | "installed-interim"
      readonly checkpoint: Snapshot<RetainedInstallationV3>
      readonly note: Snapshot<Extract<RetainedOutcome, { kind: "inactive-proposal" }>["note"]>
      readonly agreement: "confirmed"
      readonly activation: "held"
    }
  | {
      readonly kind: "inactive-proposal"
      readonly checkpoint: Snapshot<RetainedInterim>
      readonly note: Snapshot<Extract<RetainedOutcome, { kind: "inactive-proposal" }>["note"]>
      readonly agreement?: "confirmed"
    }
  | { readonly kind: "blocked-source"; readonly checkpoint: Snapshot<RetainedInterim>; readonly agreement?: "confirmed" }
  | { readonly kind: "pending-agreement"; readonly checkpoint: Snapshot<RetainedAgreementV2>; readonly activation: "held" }
  | { readonly kind: "held"; readonly reason: "absent" | "invalid" | "newer-version" | "newer-layout" | "source" | "canonical" | "history" | "checkpoint" }
  | { readonly kind: "unavailable"; readonly reason: "startup" | "stale" | "disposed" }

function newer(current: unknown): number | undefined {
  if (!isDataRecord(current) || !isDataRecord(current.canonical)) return
  const schema = Object.getOwnPropertyDescriptor(current.canonical, "schema")?.value
  return typeof schema === "number" && Number.isSafeInteger(schema) && schema > STORAGE_SCHEMA_VERSION ? schema : undefined
}
function snapshotIssue(current: InterimPersistenceSnapshot): Extract<InterimRetentionResult, { kind: "invalid" | "unrepresentable" }> | undefined {
  if (
    !isDataRecord(current) ||
    !isRecord(current.source) ||
    !isRecord(current.canonical) ||
    !isDataRecord(current.checkpoint) ||
    !fact(current.historicalAuthorization) ||
    !fact(current.priorCredentialPresence) ||
    Object.keys(current.source).some(key => !isInterimSourceKey(key)) ||
    Object.keys(current.canonical).some(key => !isInterimCanonicalKey(key)) ||
    !(
      (current.checkpoint.kind === "absent" && Object.keys(current.checkpoint).length === 1) ||
      (current.checkpoint.kind === "present" && Object.hasOwn(current.checkpoint, "value") && Object.keys(current.checkpoint).length === 2)
    )
  )
    return { kind: "invalid", reason: "snapshot" }
  if (!isJsonObject(current.source)) return { kind: "unrepresentable", reason: "source" }
  if (!isJsonObject(current.canonical)) return { kind: "unrepresentable", reason: "canonical" }
}
function difference(
  saved: { readonly source: unknown; readonly canonical: unknown; readonly historicalAuthorization: unknown; readonly priorCredentialPresence: unknown },
  current: InterimPersistenceSnapshot
): "source" | "canonical" | "history" | undefined {
  if (!sameJson(saved.source, current.source)) return "source"
  if (!sameJson(saved.canonical, current.canonical)) return "canonical"
  if (!sameJson(saved.historicalAuthorization, current.historicalAuthorization) || !sameJson(saved.priorCredentialPresence, current.priorCredentialPresence)) return "history"
}
export function retainedCheckpointDifference(checkpoint: Snapshot<RetainedInterim | RetainedAgreementV2>, current: InterimPersistenceSnapshot): InterimInstallationDifference
export function retainedCheckpointDifference(checkpoint: Snapshot<RetainedInstallationV3>, current: InterimPersistenceSnapshot, history: RetainedInstallationHistory): InterimInstallationDifference
export function retainedCheckpointDifference(
  checkpoint: Snapshot<RetainedInterim | RetainedAgreementV2 | RetainedInstallationV3>,
  current: InterimPersistenceSnapshot,
  history?: RetainedInstallationHistory
): "source" | "canonical" | "history" | "checkpoint" | undefined {
  if (checkpoint.v === 3) return history === undefined ? "history" : retainedInstallationDifference({ checkpoint, current, history })
  if (snapshotIssue(current)) return "source"
  if (current.checkpoint.kind !== "present" || !sameJson(checkpoint, current.checkpoint.value)) return "checkpoint"
  if (checkpoint.v === 1) return difference(checkpoint, current)
  const original = checkpoint.retained
  const canonical: unknown = original.canonical
  if (!isJsonObject(canonical)) return "canonical"
  const after = { ...canonical, device: Object.getOwnPropertyDescriptor(checkpoint.agreement.effect, "device")?.value }
  if (checkpoint.agreement.kind === "accepted" && sameJson(original.canonical, current.canonical)) return difference(original, current)
  return difference({ ...original, canonical: after }, current)
}
export function recoveredRetainedAgreementDifference(
  checkpoint: Snapshot<RetainedAgreementV2>,
  current: InterimPersistenceSnapshot,
  currentAgreement: NonNullable<Device["consent"]>,
  progress: "accepted" | "terminal"
): "source" | "canonical" | "history" | "checkpoint" | undefined {
  if (snapshotIssue(current)) return "source"
  if (checkpoint.agreement.kind !== "accepted") return "checkpoint"
  const confirmed = { ...checkpoint, agreement: { ...checkpoint.agreement, kind: "confirmed" } }
  if (current.checkpoint.kind !== "present" || !(sameJson(checkpoint, current.checkpoint.value) || (progress === "terminal" && sameJson(confirmed, current.checkpoint.value)))) return "checkpoint"
  const original = checkpoint.retained
  const effectDevice: unknown = checkpoint.agreement.effect.device,
    canonical: unknown = original.canonical
  if (!isJsonObject(effectDevice) || !isJsonObject(canonical)) return "canonical"
  return difference({ ...original, canonical: { ...canonical, device: { ...effectDevice, consent: { ...currentAgreement } } } }, current)
}
export function recoveredRetainedV1AgreementDifference(
  retained: Snapshot<RetainedInterim>,
  accepted: Snapshot<AcceptedRetainedAgreementV2>,
  current: InterimPersistenceSnapshot,
  currentAgreement: NonNullable<Device["consent"]>,
  checkpoint: "v1" | "accepted" | "confirmed"
): "source" | "canonical" | "history" | "checkpoint" | undefined {
  if (snapshotIssue(current)) return "source"
  const original = readRetainedInterim(retained),
    parsed = readRetainedCheckpoint(accepted)
  if (original.kind !== "valid" || parsed.kind !== "agreement" || parsed.checkpoint.agreement.kind !== "accepted" || !sameJson(accepted.retained, retained)) return "checkpoint"
  const expected = checkpoint === "v1" ? retained : checkpoint === "accepted" ? accepted : { ...accepted, agreement: { ...accepted.agreement, kind: "confirmed" } }
  if (current.checkpoint.kind !== "present" || !sameJson(expected, current.checkpoint.value)) return "checkpoint"
  const device = retainedAgreementDevice(retained, currentAgreement),
    canonical: unknown = retained.canonical
  if (!device || !isJsonObject(canonical) || !Object.hasOwn(canonical, "device")) return "canonical"
  return difference({ ...retained, canonical: { ...canonical, device } }, current)
}
export function projectInterimNote(input: { readonly checkpoint: unknown; readonly current: InterimPersistenceSnapshot }): InterimNoteRead {
  if (newer(input.current) !== undefined) return { kind: "held", reason: "newer-layout" }
  if (snapshotIssue(input.current)) return { kind: "held", reason: "invalid" }
  const read = readRetainedCheckpoint(input.checkpoint)
  if (read.kind === "authority") {
    if (read.checkpoint.handoff.kind !== "canonical") return { kind: "held", reason: "history" }
    if (input.current.checkpoint.kind !== "present" || !sameJson(input.checkpoint, input.current.checkpoint.value)) return { kind: "held", reason: "checkpoint" }
    const original = archiveRetained(read.checkpoint.archive)
    if (!sameJson(original.source, input.current.source)) return { kind: "held", reason: "source" }
    if (!sameJson(original.historicalAuthorization, input.current.historicalAuthorization) || !sameJson(original.priorCredentialPresence, input.current.priorCredentialPresence))
      return { kind: "held", reason: "history" }
    if (original.outcome.kind !== "inactive-proposal") return { kind: "held", reason: "invalid" }
    return { kind: "canonical-archive", checkpoint: read.checkpoint, note: original.outcome.note, activation: "canonical", recovery: "retained-inactive" }
  }
  if (read.kind === "installation" || read.kind === "recovery") return { kind: "held", reason: "history" }
  if (read.kind !== "valid" && read.kind !== "agreement") return { kind: "held", reason: read.kind }
  if (input.current.checkpoint.kind !== "present") return { kind: "held", reason: "checkpoint" }
  const present = readRetainedCheckpoint(input.current.checkpoint.value)
  if (present.kind === "installation" || present.kind === "recovery" || present.kind === "authority") return { kind: "held", reason: "history" }
  if (present.kind !== "valid" && present.kind !== "agreement") return { kind: "held", reason: present.kind }
  if (!sameJson(input.checkpoint, input.current.checkpoint.value)) return { kind: "held", reason: "checkpoint" }
  const changed = retainedCheckpointDifference(read.checkpoint, input.current)
  if (changed) return { kind: "held", reason: changed }
  if (read.kind === "agreement" && read.checkpoint.agreement.kind === "accepted") return Object.freeze({ kind: "pending-agreement", checkpoint: read.checkpoint, activation: "held" })
  const checkpoint = read.kind === "agreement" ? read.checkpoint.retained : read.checkpoint
  const status = read.kind === "agreement" ? { agreement: "confirmed" as const } : {}
  return checkpoint.outcome.kind === "inactive-proposal"
    ? Object.freeze({ kind: "inactive-proposal", checkpoint, note: checkpoint.outcome.note, ...status })
    : Object.freeze({ kind: "blocked-source", checkpoint, ...status })
}
export function projectInterimInstallationNote(input: { readonly checkpoint: unknown; readonly current: InterimPersistenceSnapshot; readonly history: RetainedInstallationHistory }): InterimNoteRead {
  if (newer(input.current) !== undefined) return { kind: "held", reason: "newer-layout" }
  if (snapshotIssue(input.current)) return { kind: "held", reason: "invalid" }
  const read = readRetainedCheckpoint(input.checkpoint)
  if (read.kind !== "installation") return { kind: "held", reason: read.kind === "newer-version" ? "newer-version" : "invalid" }
  const changed = retainedInstallationDifference({ checkpoint: read.checkpoint, current: input.current, history: input.history })
  if (changed) return { kind: "held", reason: changed }
  const outcome = read.checkpoint.agreed.retained.outcome
  if (outcome.kind !== "inactive-proposal") return { kind: "held", reason: "invalid" }
  return Object.freeze({
    kind: read.checkpoint.installation.kind === "accepted" ? "pending-installation" : "installed-interim",
    checkpoint: read.checkpoint,
    note: outcome.note,
    agreement: "confirmed",
    activation: "held"
  })
}
export async function executeInterimRetention(deps: {
  readonly local: Pick<LocalWriteStorage, "get" | "set">
  readonly snapshot: () => Promise<InterimPersistenceSnapshot>
  readonly context: (initial: InterimPersistenceSnapshot) => InterimConversionContext
  readonly isStopped: () => boolean
}): Promise<InterimRetentionResult> {
  let initial: InterimPersistenceSnapshot
  try {
    initial = await deps.snapshot()
  } catch (error) {
    return { kind: "failed", stage: "snapshot", error }
  }
  if (deps.isStopped()) return { kind: "stale", reason: "stopped" }
  const version = newer(initial)
  if (version !== undefined) return { kind: "newer-layout", version }
  const issue = snapshotIssue(initial)
  if (issue) return issue
  if (initial.checkpoint.kind === "present") {
    const read = readRetainedCheckpoint(initial.checkpoint.value)
    if (read.kind === "newer-version") return { kind: "newer-checkpoint", version: read.version }
    if (read.kind === "authority") {
      try {
        const raw = await deps.local.get(null)
        if (!isJsonObject(raw)) return { kind: "invalid", reason: "snapshot" }
        const records = copyJson(raw),
          current = await deps.snapshot()
        if (deps.isStopped()) return { kind: "stale", reason: "stopped" }
        if (snapshotIssue(current)) return { kind: "invalid", reason: "snapshot" }
        const selectedMap = (keep: (key: string) => boolean) => Object.fromEntries(Object.entries(records).filter(([key]) => keep(key)))
        if (
          !sameJson(initial, current) ||
          !sameJson(selectedMap(isInterimSourceKey), current.source) ||
          !sameJson(selectedMap(isInterimCanonicalKey), current.canonical) ||
          !sameJson({ kind: "present", value: records[interimConversionKey] }, current.checkpoint)
        )
          return { kind: "stale", reason: "checkpoint" }
        const checkpoint = read.checkpoint,
          original = archiveRetained(checkpoint.archive)
        if (!coversArchivedSource(records, checkpoint)) return { kind: "stale", reason: "source" }
        if (!sameJson(original.historicalAuthorization, current.historicalAuthorization) || !sameJson(original.priorCredentialPresence, current.priorCredentialPresence))
          return { kind: "stale", reason: "history" }
        if (checkpoint.handoff.kind === "canonical") return { kind: "canonical-authority", checkpoint, owner: "required" }
        const anchor = currentAuthorityAnchor(records)
        if (!anchor || !sameJson(anchor.history, checkpoint.handoff.anchor.history) || !sameJson(anchor.join, checkpoint.handoff.anchor.join)) return { kind: "stale", reason: "history" }
        if (!sameJson(anchor.canonical, checkpoint.handoff.anchor.canonical)) return { kind: "stale", reason: "canonical" }
        return { kind: "pending-authority", checkpoint }
      } catch (error) {
        return { kind: "failed", stage: "snapshot", error }
      }
    }
    if (read.kind === "recovery") {
      try {
        const raw = await deps.local.get(null)
        if (!isJsonObject(raw)) return { kind: "invalid", reason: "snapshot" }
        const records = copyJson(raw),
          history = recoveryHistory(records),
          current = await deps.snapshot()
        if (deps.isStopped()) return { kind: "stale", reason: "stopped" }
        if (!history) return { kind: "stale", reason: "history" }
        if (snapshotIssue(current)) return { kind: "invalid", reason: "snapshot" }
        const selectedMap = (keep: (key: string) => boolean) => Object.fromEntries(Object.entries(records).filter(([key]) => keep(key)))
        if (
          !sameJson(initial, current) ||
          !sameJson(selectedMap(isInterimSourceKey), current.source) ||
          !sameJson(selectedMap(isInterimCanonicalKey), current.canonical) ||
          !sameJson({ kind: "present", value: records[interimConversionKey] }, current.checkpoint)
        )
          return { kind: "stale", reason: "checkpoint" }
        const changed = retainedRecoveryDifference({ checkpoint: read.checkpoint, current, history })
        if (changed) return { kind: "stale", reason: changed }
        return { kind: read.checkpoint.pending.kind === "none" ? "confirmed-recovery" : "pending-recovery", checkpoint: read.checkpoint }
      } catch (error) {
        return { kind: "failed", stage: "snapshot", error }
      }
    }
    if (read.kind === "installation") {
      try {
        const rawRecords = await deps.local.get(null)
        if (!isJsonObject(rawRecords)) return { kind: "invalid", reason: "snapshot" }
        const records = copyJson(rawRecords)
        const history = readInterimInstallationHistory(records)
        if (history.kind !== "history") return { kind: "stale", reason: "history" }
        const selectedMap = (keep: (key: string) => boolean) => Object.fromEntries(Object.entries(records).filter(([key]) => keep(key)))
        const present = Object.hasOwn(records, interimConversionKey) ? { kind: "present", value: records[interimConversionKey] } : { kind: "absent" }
        const current = await deps.snapshot()
        if (deps.isStopped()) return { kind: "stale", reason: "stopped" }
        if (snapshotIssue(current)) return { kind: "invalid", reason: "snapshot" }
        if (
          !sameJson(initial, current) ||
          !sameJson(selectedMap(isInterimSourceKey), current.source) ||
          !sameJson(selectedMap(isInterimCanonicalKey), current.canonical) ||
          !sameJson(present, current.checkpoint)
        )
          return { kind: "stale", reason: "checkpoint" }
        const changed = retainedInstallationDifference({ checkpoint: read.checkpoint, current, history: history.history })
        if (changed) return { kind: "stale", reason: changed }
        return { kind: read.checkpoint.installation.kind === "accepted" ? "pending-installation" : "installed-interim", checkpoint: read.checkpoint }
      } catch (error) {
        return { kind: "failed", stage: "snapshot", error }
      }
    }
    if (read.kind !== "valid" && read.kind !== "agreement") return { kind: "invalid", reason: "checkpoint" }
    const changed = retainedCheckpointDifference(read.checkpoint, initial)
    if (changed) return { kind: "stale", reason: changed }
    return read.kind === "agreement"
      ? { kind: read.checkpoint.agreement.kind === "accepted" ? "pending-agreement" : "retained-agreement", checkpoint: read.checkpoint }
      : { kind: "retained-but-held", checkpoint: read.checkpoint, observation: { kind: "existing" } }
  }
  if (!hasInterimEvidence(initial.source)) return { kind: "not-interim" }
  initial = copyJson(initial)
  const suppliedContext = deps.context(initial)
  if (!conversionContext(suppliedContext)) return { kind: "invalid", reason: "context" }
  const context = copyJson(suppliedContext)
  if (!isJsonObject(initial.source) || !isJsonObject(initial.canonical)) return { kind: "invalid", reason: "snapshot" }
  const base = { source: initial.source, canonical: initial.canonical, historicalAuthorization: initial.historicalAuthorization, priorCredentialPresence: initial.priorCredentialPresence }
  const outcome = planInterimConversion(inputFor(base), context)
  if (outcome.kind !== "blocked" && outcome.kind !== "inactive-proposal") return { kind: "invalid", reason: "snapshot" }
  const intended = {
    v: 1,
    kind: "retained-interim",
    ...base,
    context,
    outcome,
    recovery: outcome.reviewFacts.conversionShortcut.kind === "validated-context" ? "available" : "unavailable"
  } satisfies RetainedInterim
  const read = readRetainedInterim(intended)
  if (read.kind !== "valid" || !isJsonValue(intended)) return { kind: "invalid", reason: "checkpoint" }
  const checkpoint = read.checkpoint
  let preflight: InterimPersistenceSnapshot
  try {
    preflight = await deps.snapshot()
  } catch (error) {
    return { kind: "failed", stage: "preflight", error }
  }
  if (deps.isStopped()) return { kind: "stale", reason: "stopped" }
  if (snapshotIssue(preflight)) return { kind: "stale", reason: "source" }
  const changed = difference(checkpoint, preflight)
  if (changed) return { kind: "stale", reason: changed }
  if (preflight.checkpoint.kind !== "absent") return { kind: "stale", reason: "checkpoint" }
  let observation: WriteObservation = { kind: "resolved" }
  try {
    await deps.local.set({ [interimConversionKey]: copyJson(intended) })
  } catch (error) {
    observation = { kind: "rejected", error }
  }
  let observed: InterimPersistenceSnapshot
  try {
    observed = await deps.snapshot()
  } catch (error) {
    return { kind: "unconfirmed", observation, cause: { kind: "read-failed", error } }
  }
  if (deps.isStopped()) return { kind: "unconfirmed", observation, cause: { kind: "stopped" } }
  if (snapshotIssue(observed) || difference(checkpoint, observed)) return { kind: "unconfirmed", observation, cause: { kind: "readback" } }
  if (observed.checkpoint.kind === "present" && sameJson(observed.checkpoint.value, intended)) return { kind: "retained-but-held", checkpoint, observation }
  if (observation.kind === "rejected" && observed.checkpoint.kind === "absent") return { kind: "failed", stage: "set", observation }
  return { kind: "unconfirmed", observation, cause: { kind: "readback" } }
}
