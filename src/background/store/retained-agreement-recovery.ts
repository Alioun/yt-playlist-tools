import type { Origin } from "../../shared/contracts/results"
import type { JsonObject } from "../../shared/contracts/json"
import type { AgreementWrite } from "./consent-agreement"
import { readConsentDevice, freezeConsentValue, type Agreement, sameConsentValue as sameValue } from "./consent-withdrawal"
import { sameSyncJson } from "./sync-write-admission"
import { interimConversionKey, readRetainedInterim, isInterimSourceKey, isInterimCanonicalKey, type InterimPersistenceSnapshot, type AcceptedRetainedAgreementV2 } from "./interim-persistence"
import type { ConfirmedRetainedAgreementV2 } from "./interim-installation"
import { readRetainedCheckpoint } from "./interim-checkpoint"
import { recoveredRetainedAgreementDifference, recoveredRetainedV1AgreementDifference } from "./interim-retention"
import {
  consentJobsKey,
  parseConsentJobs,
  v1ReceiptIdentity,
  retainedLedgerFor,
  type RetainedV1Descriptor,
  type ConsentRetainedV1Proposal,
  type RetainedAgreementJobIdentity,
  type ConsentJobs,
  type ConsentRetainedAgreementJob
} from "./consent-jobs"
import {
  classifyConsentWork,
  confirmedRecord,
  retainedSelection,
  retainedV1Selection,
  v1Proposal,
  type HeldWorkView,
  type RetainedAgreementRecoveryStage,
  type RetainedV1AcceptanceView,
  type RetainedObservation
} from "./consent-work"
import { isJsonObject } from "../../shared/contracts/json"

type UiOrigin = Extract<Origin, { kind: "ui" }>
export type RetainedCapture = { readonly origin: UiOrigin; readonly records: JsonObject; readonly revision: number; readonly retained?: RetainedObservation }
type Declined = { readonly kind: "unavailable"; readonly reason: "stale" } | { readonly kind: "refused"; readonly reason: "not-agreed" }
type RetainedAgreementDependencies = RetainedObservers & {
  set(items: JsonObject): Promise<void>
  executeRetainedAgreement?(permit: ExactRetainedAgreementPermit): Promise<RetainedAgreementRecoveryExecution>
  executeRetainedV1Acceptance?(permit: ExactRetainedV1AcceptancePermit): Promise<RetainedV1AcceptanceExecution>
}
export type RetainedAgreementRecoveryExecution =
  | {
      readonly kind: "confirmed"
      readonly original: Agreement
      readonly current: Agreement
      readonly activation: "held"
      readonly mutations: readonly { readonly stage: RetainedAgreementRecoveryStage; readonly write: AgreementWrite }[]
    }
  | { readonly kind: "unavailable"; readonly reason: "stale" | "disposed" | "consent-held" }
  | { readonly kind: "failed"; readonly stage: RetainedAgreementRecoveryStage; readonly write: Extract<AgreementWrite, { kind: "rejected" }> }
  | { readonly kind: "unconfirmed"; readonly stage: RetainedAgreementRecoveryStage; readonly write: AgreementWrite; readonly cause: "different" | "read-failed" | "stopped"; readonly error?: unknown }
type ConfirmedPermissionWrite<S extends "prepare" | "authorize"> = { readonly stage: S; readonly write: AgreementWrite }
export type RetainedPermissionWrites = readonly [ConfirmedPermissionWrite<"prepare">, ConfirmedPermissionWrite<"authorize">]
export type PermissionPrefix = readonly [] | readonly [ConfirmedPermissionWrite<"prepare">] | RetainedPermissionWrites
export type RetainedV1RecoveryJob = {
  readonly deviceId: string
  readonly occurrence: number
  readonly operation: { readonly kind: "retained-v1-acceptance"; readonly proposal: RetainedV1Descriptor }
  readonly original: Agreement
}
export type RetainedV1RecoveryCompletion = {
  readonly operation: "retained-v1-acceptance"
  readonly result: {
    readonly kind: "confirmed"
    readonly acceptance: { readonly kind: "confirmed"; readonly write: AgreementWrite } | { readonly kind: "already-present" }
    readonly receipt: Extract<RetainedAgreementRecoveryExecution, { kind: "confirmed" }>
    readonly activation: "held"
  }
}
type V1Progress = { readonly proposal: RetainedV1Descriptor; readonly registration: RetainedV1AcceptanceView["registration"]; readonly confirmedPermissionWrites: PermissionPrefix }
type V1Fault =
  | (V1Progress & {
      readonly kind: "failed"
      readonly operation: "retained-v1-acceptance"
      readonly stage: "prepare" | "authorize" | "accept"
      readonly error: unknown
      readonly write?: Extract<AgreementWrite, { kind: "rejected" }>
    })
  | (V1Progress & {
      readonly kind: "unconfirmed"
      readonly operation: "retained-v1-acceptance"
      readonly stage: "prepare" | "authorize" | "accept"
      readonly write: AgreementWrite
      readonly cause: "different" | "read-failed" | "stopped"
      readonly error?: unknown
    })
export type RetainedAgreementRecoveryOutcome =
  | V1Fault
  | {
      readonly kind: "recovered"
      readonly job: RetainedV1RecoveryJob
      readonly completion: RetainedV1RecoveryCompletion
      readonly permissionWrites: RetainedPermissionWrites
      readonly remaining: readonly HeldWorkView[]
    }
  | {
      readonly kind: "authorized-pending"
      readonly job: RetainedV1RecoveryJob
      readonly reason: "executor"
      readonly permissionWrites: RetainedPermissionWrites
      readonly acceptance: RetainedV1RecoveryCompletion["result"]["acceptance"]
      readonly observation: RetainedAgreementRecoveryExecution
      readonly completionCheck: { readonly kind: "not-complete" | "different" | "stopped" } | { readonly kind: "read-failed"; readonly error: unknown }
    }
  | {
      readonly kind: "recovered"
      readonly job: RetainedAgreementJobIdentity
      readonly completion: { readonly operation: "retained-agreement"; readonly result: Extract<RetainedAgreementRecoveryExecution, { kind: "confirmed" }> }
      readonly permissionWrites: RetainedPermissionWrites
      readonly remaining: readonly HeldWorkView[]
    }
  | {
      readonly kind: "authorized-pending"
      readonly job: RetainedAgreementJobIdentity
      readonly reason: "executor"
      readonly observation: RetainedAgreementRecoveryExecution
      readonly permissionWrites: RetainedPermissionWrites
      readonly completionCheck: { readonly kind: "not-complete" | "different" | "stopped" } | { readonly kind: "read-failed"; readonly error: unknown }
    }
  | {
      readonly kind: "failed"
      readonly job: RetainedAgreementJobIdentity
      readonly confirmedPermissionWrites: PermissionPrefix
      readonly stage: "prepare" | "authorize"
      readonly error: unknown
      readonly write?: Extract<AgreementWrite, { kind: "rejected" }>
    }
  | {
      readonly kind: "unconfirmed"
      readonly job: RetainedAgreementJobIdentity
      readonly confirmedPermissionWrites: PermissionPrefix
      readonly stage: "prepare" | "authorize"
      readonly write: AgreementWrite
      readonly cause: "different" | "read-failed" | "stopped"
      readonly error?: unknown
    }

export type RetainedObservers = {
  observe(): Promise<Readonly<Record<string, unknown>>>
  observeRetainedAgreement?(): Promise<InterimPersistenceSnapshot | undefined>
  revision(): number
  stopped(): boolean
}
export async function observeRetained(deps: RetainedObservers): Promise<RetainedObservation | undefined> {
  if (!deps.observeRetainedAgreement) return
  const first = await deps.observe(),
    source = await deps.observeRetainedAgreement(),
    revision = deps.revision(),
    second = await deps.observe()
  if (!isJsonObject(first) || !isJsonObject(second) || !source || !isJsonObject(source) || revision !== deps.revision() || !sameSyncJson(first, second)) return
  if (
    !sameValue(source.source, Object.fromEntries(Object.entries(second).filter(([key]) => isInterimSourceKey(key)))) ||
    !sameValue(source.canonical, Object.fromEntries(Object.entries(second).filter(([key]) => isInterimCanonicalKey(key)))) ||
    !sameValue(source.checkpoint, Object.hasOwn(second, interimConversionKey) ? { kind: "present", value: second[interimConversionKey] } : { kind: "absent" })
  )
    return
  return { records: freezeConsentValue(second), snapshot: freezeConsentValue(source), revision }
}
function replaceRetained(ledger: ConsentJobs, entry: ConsentRetainedAgreementJob): ConsentJobs {
  const index = ledger.jobs.findIndex(job => job.identity.occurrence === entry.identity.occurrence)
  return index < 0 ? { ...ledger, next: ledger.next + 1, jobs: [...ledger.jobs, entry] } : { ...ledger, jobs: ledger.jobs.map((job, position) => (position === index ? entry : job)) }
}
export function v1SnapshotMatches(view: RetainedV1AcceptanceView, snapshot: InterimPersistenceSnapshot): boolean {
  const retained = readRetainedInterim(view.proposal.retained),
    accepted = readRetainedCheckpoint(view.proposal.accepted)
  return (
    retained.kind === "valid" &&
    accepted.kind === "agreement" &&
    accepted.checkpoint.agreement.kind === "accepted" &&
    recoveredRetainedV1AgreementDifference(retained.checkpoint, { ...accepted.checkpoint, agreement: accepted.checkpoint.agreement }, snapshot, view.current, view.checkpoint) === undefined
  )
}
export function retainedHistoryMatches(record: JsonObject, current: InterimPersistenceSnapshot): boolean {
  const parsed = readRetainedCheckpoint(record)
  return (
    parsed.kind === "agreement" &&
    sameValue(parsed.checkpoint.retained.historicalAuthorization, current.historicalAuthorization) &&
    sameValue(parsed.checkpoint.retained.priorCredentialPresence, current.priorCredentialPresence)
  )
}
const exactRetainedAgreement = Symbol("exact-retained-agreement")
export type ExactRetainedAgreementPermit = { readonly [exactRetainedAgreement]: true }
type RetainedBinding = {
  readonly identity: RetainedAgreementJobIdentity
  readonly current: Agreement
  readonly generation: number
  readonly device: JsonObject
  readonly deps: RetainedObservers
  observation: RetainedObservation
}
const retainedPermits = new WeakMap<ExactRetainedAgreementPermit, RetainedBinding>()
function permittedRetained(binding: RetainedBinding, observation: RetainedObservation): ConsentRetainedAgreementJob | undefined {
  const read = readConsentDevice(observation.records),
    ledger = parseConsentJobs(observation.records[consentJobsKey])
  if (
    binding.deps.stopped() ||
    read.kind !== "supported" ||
    !read.control ||
    read.control.state.kind !== "agreed" ||
    read.control.generation !== binding.generation ||
    !sameValue(read.control.state.current, binding.current) ||
    !sameValue(read.raw, binding.device)
  )
    return
  const job = ledger?.jobs.find(job => sameValue(job.identity, binding.identity))
  if (
    !job ||
    job.identity.operation.kind !== "retained-agreement" ||
    (job.permission.kind !== "armed" && job.permission.kind !== "retiring" && job.permission.kind !== "done") ||
    (job.permission.kind !== "done" && (job.permission.generation !== binding.generation || !sameValue(job.permission.current, binding.current)))
  )
    return
  const checkpoint = readRetainedCheckpoint(binding.identity.operation.record)
  if (checkpoint.kind !== "agreement" || recoveredRetainedAgreementDifference(checkpoint.checkpoint, observation.snapshot, binding.current, job.progress.kind)) return
  if (job.progress.kind === "accepted" && job.permission.kind === "armed") return { ...job, identity: binding.identity, progress: { kind: "accepted" }, permission: job.permission }
  if (job.progress.kind === "terminal") return { ...job, identity: binding.identity, progress: { kind: "terminal" }, permission: job.permission }
}
export type RetainedAgreementRecoveryPorts = {
  setLedger(ledger: ConsentJobs): Promise<void>
  setConfirmed(record: ConfirmedRetainedAgreementV2): Promise<void>
}
export async function executeExactRetainedAgreement(permit: ExactRetainedAgreementPermit, ports: RetainedAgreementRecoveryPorts): Promise<RetainedAgreementRecoveryExecution> {
  const binding = retainedPermits.get(permit)
  retainedPermits.delete(permit)
  if (!binding) return { kind: "unavailable", reason: "stale" }
  const mutations: { stage: RetainedAgreementRecoveryStage; write: AgreementWrite }[] = []
  for (const stage of ["retire", "record", "done"] as const) {
    if (binding.deps.stopped()) return { kind: "unavailable", reason: "disposed" }
    let before: RetainedObservation | undefined
    try {
      before = await observeRetained(binding.deps)
    } catch {
      return { kind: "unavailable", reason: "stale" }
    }
    if (!before || before.revision !== binding.observation.revision || !sameValue(before.records, binding.observation.records) || !sameValue(before.snapshot, binding.observation.snapshot))
      return { kind: "unavailable", reason: "stale" }
    const job = permittedRetained(binding, before),
      ledger = retainedLedgerFor(before.records, binding.identity.deviceId),
      confirmed = confirmedRecord(binding.identity.operation.record)
    if (!job || !ledger || !confirmed) return { kind: "unavailable", reason: "consent-held" }
    if (stage === "record" && sameValue(before.records[interimConversionKey], confirmed)) continue
    if (stage !== "retire" && (job.progress.kind !== "terminal" || job.permission.kind !== "retiring")) return { kind: "unavailable", reason: "stale" }
    if (stage === "done" && !sameValue(before.records[interimConversionKey], confirmed)) return { kind: "unavailable", reason: "stale" }
    const next: ConsentRetainedAgreementJob = {
      identity: binding.identity,
      progress: { kind: "terminal" },
      permission: stage === "done" ? { kind: "done" } : { kind: "retiring", generation: binding.generation, current: binding.current }
    }
    const nextLedger = replaceRetained(ledger, next)
    const expected: JsonObject = { ...before.records, ...(stage === "record" ? { [interimConversionKey]: confirmed } : { [consentJobsKey]: nextLedger }) }
    if (binding.deps.stopped() || before.revision !== binding.deps.revision()) return { kind: "unavailable", reason: "disposed" }
    let write: AgreementWrite = { kind: "resolved" }
    try {
      if (stage === "record") await ports.setConfirmed(confirmed)
      else await ports.setLedger(nextLedger)
    } catch (error) {
      write = { kind: "rejected", error }
    }
    let after: RetainedObservation | undefined
    try {
      after = await observeRetained(binding.deps)
    } catch (error) {
      return { kind: "unconfirmed", stage, write, cause: "read-failed", error }
    }
    if (binding.deps.stopped()) return { kind: "unconfirmed", stage, write, cause: "stopped" }
    if (!after || !sameSyncJson(expected, after.records) || !retainedHistoryMatches(binding.identity.operation.record, after.snapshot) || !permittedRetained(binding, after)) {
      if (write.kind === "rejected" && after && sameSyncJson(before.records, after.records) && sameValue(before.snapshot, after.snapshot)) return { kind: "failed", stage, write }
      return { kind: "unconfirmed", stage, write, cause: "different" }
    }
    binding.observation = after
    mutations.push({ stage, write })
  }
  return { kind: "confirmed", original: binding.identity.original, current: binding.current, activation: "held", mutations }
}
export async function recoverRetained(
  deps: RetainedAgreementDependencies,
  origin: UiOrigin,
  capture: RetainedCapture,
  selected: Extract<HeldWorkView, { kind: "retained-agreement" }>
): Promise<RetainedAgreementRecoveryOutcome | Declined> {
  let stage: "prepare" | "authorize" = "prepare",
    prefix: PermissionPrefix = []
  let identity: RetainedAgreementJobIdentity = { deviceId: "", occurrence: selected.occurrence, operation: { kind: "retained-agreement", record: selected.record }, original: selected.original }
  try {
    if (!deps.executeRetainedAgreement || !capture.retained || !sameValue(origin, capture.origin) || deps.revision() !== capture.revision) return { kind: "unavailable", reason: "stale" }
    let observation = await observeRetained(deps)
    if (
      !observation ||
      deps.stopped() ||
      observation.revision !== capture.revision ||
      !sameValue(observation.records, capture.records) ||
      !sameValue(observation.snapshot, capture.retained.snapshot) ||
      !retainedHistoryMatches(selected.record, observation.snapshot)
    )
      return { kind: "unavailable", reason: "stale" }
    const read = readConsentDevice(observation.records)
    if (read.kind !== "supported" || !read.control || read.control.state.kind !== "agreed" || !read.device.consent) return { kind: "refused", reason: "not-agreed" }
    let ledger = retainedLedgerFor(observation.records, read.device.id)
    const again = retainedSelection(observation.records, ledger)
    if (!ledger || !again || again.occurrence !== selected.occurrence || !sameValue(again.record, selected.record)) return { kind: "unavailable", reason: "stale" }
    const existing = ledger.jobs.find(job => job.identity.operation.kind === "retained-agreement" && job.identity.occurrence === selected.occurrence)
    identity = { deviceId: read.device.id, occurrence: selected.occurrence, operation: { kind: "retained-agreement", record: selected.record }, original: selected.original }
    for (const permission of ["prepared", "armed"] as const) {
      stage = permission === "prepared" ? "prepare" : "authorize"
      const entry: ConsentRetainedAgreementJob =
        existing?.progress.kind === "terminal"
          ? { identity, progress: { kind: "terminal" }, permission: { kind: permission, generation: read.control.generation, current: read.device.consent } }
          : { identity, progress: { kind: "accepted" }, permission: { kind: permission, generation: read.control.generation, current: read.device.consent } }
      const next = replaceRetained(ledger, entry),
        expected: JsonObject = { ...observation.records, [consentJobsKey]: next }
      const before = await observeRetained(deps)
      if (!before || deps.stopped() || before.revision !== observation.revision || !sameValue(before.records, observation.records) || !sameValue(before.snapshot, observation.snapshot)) {
        if (prefix.length) return { kind: "failed", stage, job: identity, confirmedPermissionWrites: prefix, error: new Error("Retained authorization preflight is stale") }
        return { kind: "unavailable", reason: "stale" }
      }
      let write: AgreementWrite = { kind: "resolved" }
      try {
        await deps.set({ [consentJobsKey]: next })
      } catch (error) {
        write = { kind: "rejected", error }
      }
      let after: RetainedObservation | undefined
      try {
        after = await observeRetained(deps)
      } catch (error) {
        return { kind: "unconfirmed", stage, job: identity, confirmedPermissionWrites: prefix, write, cause: "read-failed", error }
      }
      if (deps.stopped()) return { kind: "unconfirmed", stage, job: identity, confirmedPermissionWrites: prefix, write, cause: "stopped" }
      if (!after || !sameValue(expected, after.records) || !sameValue(observation.snapshot, after.snapshot)) {
        if (write.kind === "rejected" && after && sameValue(observation.records, after.records) && sameValue(observation.snapshot, after.snapshot))
          return { kind: "failed", stage, job: identity, confirmedPermissionWrites: prefix, error: write.error, write }
        return { kind: "unconfirmed", stage, job: identity, confirmedPermissionWrites: prefix, write, cause: "different" }
      }
      if (stage === "prepare") prefix = [{ stage: "prepare", write }]
      else if (prefix.length === 1) prefix = [prefix[0], { stage: "authorize", write }]
      observation = after
      ledger = next
    }
    if (prefix.length !== 2) return { kind: "unavailable", reason: "stale" }
    const permissionWrites = prefix,
      permit: ExactRetainedAgreementPermit = Object.freeze({ [exactRetainedAgreement]: true })
    const binding: RetainedBinding = { identity, generation: read.control.generation, current: read.device.consent, device: read.raw, observation, deps }
    retainedPermits.set(permit, binding)
    let result: RetainedAgreementRecoveryExecution
    try {
      result = await deps.executeRetainedAgreement(permit)
    } finally {
      retainedPermits.delete(permit)
    }
    let after: RetainedObservation | undefined
    try {
      after = await observeRetained(deps)
    } catch (error) {
      return { kind: "authorized-pending", job: identity, reason: "executor", observation: result, permissionWrites, completionCheck: { kind: "read-failed", error } }
    }
    const pending = (kind: "not-complete" | "different" | "stopped"): RetainedAgreementRecoveryOutcome => ({
      kind: "authorized-pending",
      job: identity,
      reason: "executor",
      observation: result,
      permissionWrites,
      completionCheck: { kind }
    })
    if (deps.stopped()) return pending("stopped")
    if (!after || after.revision !== binding.observation.revision || !sameValue(after.records, binding.observation.records) || !sameValue(after.snapshot, binding.observation.snapshot))
      return pending("different")
    const completed = parseConsentJobs(after.records[consentJobsKey])?.jobs.find(job => sameValue(job.identity, identity))
    if (
      result.kind !== "confirmed" ||
      completed?.permission.kind !== "done" ||
      completed.progress.kind !== "terminal" ||
      !sameValue(after.records[interimConversionKey], confirmedRecord(selected.record))
    )
      return pending("not-complete")
    return {
      kind: "recovered",
      job: freezeConsentValue(identity),
      completion: { operation: "retained-agreement", result },
      permissionWrites,
      remaining: freezeConsentValue(classifyConsentWork(after.records))
    }
  } catch (error) {
    return { kind: "failed", stage, job: identity, confirmedPermissionWrites: prefix, error }
  }
}

const exactRetainedV1Acceptance = Symbol("exact-retained-v1-acceptance")
export type ExactRetainedV1AcceptancePermit = { readonly [exactRetainedV1Acceptance]: true }
export type RetainedV1AcceptanceBatch = { readonly interimConversion: AcceptedRetainedAgreementV2; readonly "consent:jobs": ConsentJobs }
export type RetainedV1AcceptancePorts = { setAccepted(batch: RetainedV1AcceptanceBatch): Promise<void> }
export type RetainedV1AcceptanceExecution =
  | { readonly kind: "accepted"; readonly identity: RetainedAgreementJobIdentity; readonly write: AgreementWrite }
  | { readonly kind: "unavailable"; readonly reason: "stale" | "disposed" | "consent-held" }
  | { readonly kind: "failed"; readonly stage: "accept"; readonly write: Extract<AgreementWrite, { kind: "rejected" }> }
  | { readonly kind: "unconfirmed"; readonly stage: "accept"; readonly write: AgreementWrite; readonly cause: "different" | "read-failed" | "stopped"; readonly error?: unknown }
type V1Binding = {
  readonly view: RetainedV1AcceptanceView
  readonly generation: number
  readonly current: Agreement
  readonly device: JsonObject
  readonly deps: RetainedObservers
  readonly attempt: { live: boolean }
  readonly batch: RetainedV1AcceptanceBatch
  readonly identity: RetainedAgreementJobIdentity
  observation: RetainedObservation
}
const v1Permits = new WeakMap<ExactRetainedV1AcceptancePermit, V1Binding>()
async function v1Preflight(deps: RetainedObservers, baseline: RetainedObservation): Promise<RetainedObservation | undefined> {
  const revision = deps.revision()
  if (deps.stopped() || revision !== baseline.revision) return
  const observed = await observeRetained(deps)
  return observed &&
    !deps.stopped() &&
    observed.revision === revision &&
    deps.revision() === revision &&
    sameValue(observed.records, baseline.records) &&
    sameValue(observed.snapshot, baseline.snapshot)
    ? observed
    : undefined
}
function v1Authority(binding: Pick<V1Binding, "current" | "generation" | "device">, observation: RetainedObservation): boolean {
  const read = readConsentDevice(observation.records)
  return (
    read.kind === "supported" &&
    read.control?.state.kind === "agreed" &&
    read.control.generation === binding.generation &&
    sameValue(read.control.state.current, binding.current) &&
    sameValue(read.raw, binding.device)
  )
}
export async function executeExactRetainedV1Acceptance(permit: ExactRetainedV1AcceptancePermit, ports: RetainedV1AcceptancePorts): Promise<RetainedV1AcceptanceExecution> {
  const binding = v1Permits.get(permit)
  v1Permits.delete(permit)
  if (!binding || !binding.attempt.live) return { kind: "unavailable", reason: "stale" }
  try {
    const before = await v1Preflight(binding.deps, binding.observation)
    if (!before) return { kind: "unavailable", reason: binding.deps.stopped() ? "disposed" : "stale" }
    const ledger = retainedLedgerFor(before.records, binding.identity.deviceId),
      selected = retainedV1Selection(before.records, ledger)
    if (
      !v1Authority(binding, before) ||
      !selected ||
      !sameValue(selected.proposal, binding.view.proposal) ||
      !sameValue(selected.registration, binding.view.registration) ||
      !v1SnapshotMatches(selected, before.snapshot)
    )
      return { kind: "unavailable", reason: "consent-held" }
    const proposal = v1Proposal(ledger)
    const job = ledger?.jobs.find(job => sameValue(job.identity, binding.identity))
    const permission = proposal?.registration.kind === "unregistered" ? ("permission" in proposal ? proposal.permission : undefined) : job?.permission
    if (!permission || permission.kind !== "armed" || permission.generation !== binding.generation || !sameValue(permission.current, binding.current)) return { kind: "unavailable", reason: "stale" }
    const expected = { ...before.records, ...binding.batch }
    if (!binding.attempt.live || binding.deps.stopped() || binding.deps.revision() !== before.revision) return { kind: "unavailable", reason: "disposed" }
    let write: AgreementWrite = { kind: "resolved" }
    try {
      await ports.setAccepted(binding.batch)
    } catch (error) {
      write = { kind: "rejected", error }
    }
    let after: RetainedObservation | undefined
    try {
      after = await observeRetained(binding.deps)
    } catch (error) {
      return { kind: "unconfirmed", stage: "accept", write, cause: "read-failed", error }
    }
    if (binding.deps.stopped()) return { kind: "unconfirmed", stage: "accept", write, cause: "stopped" }
    const acceptedView = { ...binding.view, registration: { kind: "registered" as const, occurrence: binding.identity.occurrence }, checkpoint: "accepted" as const }
    if (!after || !sameValue(expected, after.records) || !v1Authority(binding, after) || !v1SnapshotMatches(acceptedView, after.snapshot)) {
      if (write.kind === "rejected" && after && sameValue(before.records, after.records) && sameValue(before.snapshot, after.snapshot)) return { kind: "failed", stage: "accept", write }
      return { kind: "unconfirmed", stage: "accept", write, cause: "different" }
    }
    binding.observation = after
    return { kind: "accepted", identity: binding.identity, write }
  } finally {
    v1Permits.delete(permit)
  }
}
export async function recoverRetainedV1(
  deps: RetainedAgreementDependencies,
  origin: UiOrigin,
  capture: RetainedCapture,
  selected: RetainedV1AcceptanceView,
  uncertainty: () => void
): Promise<RetainedAgreementRecoveryOutcome | Declined> {
  let stage: "prepare" | "authorize" | "accept" = "prepare",
    prefix: PermissionPrefix = []
  const attempt = { live: true },
    proposal = selected.proposal
  let registration = selected.registration
  const progress = (): V1Progress => ({ proposal, registration, confirmedPermissionWrites: prefix })
  const uncertain = (fault: V1Fault): V1Fault => {
    uncertainty()
    return fault
  }
  try {
    if (!deps.executeRetainedV1Acceptance || !deps.executeRetainedAgreement || !capture.retained || !sameValue(origin, capture.origin) || deps.revision() !== capture.revision)
      return { kind: "unavailable", reason: "stale" }
    let observation = await v1Preflight(deps, capture.retained)
    if (!observation || !sameValue(capture.records, observation.records) || !v1SnapshotMatches(selected, observation.snapshot)) return { kind: "unavailable", reason: "stale" }
    const read = readConsentDevice(observation.records)
    if (read.kind !== "supported" || !read.control || read.control.state.kind !== "agreed" || !read.device.consent) return { kind: "refused", reason: "not-agreed" }
    let ledger = retainedLedgerFor(observation.records, read.device.id)
    const again = retainedV1Selection(observation.records, ledger)
    if (!ledger || !again || !sameValue(again.proposal, proposal) || !sameValue(again.registration, registration)) return { kind: "unavailable", reason: "stale" }
    const authority = { current: read.device.consent, generation: read.control.generation, device: read.raw }
    for (const permission of ["prepared", "armed"] as const) {
      stage = permission === "prepared" ? "prepare" : "authorize"
      let next: ConsentJobs
      if (registration.kind === "unregistered")
        next = { ...ledger, retainedV1: { descriptor: proposal, registration, permission: { kind: permission, generation: authority.generation, current: authority.current } } }
      else {
        const identity = v1ReceiptIdentity(proposal, registration.occurrence),
          job = ledger.jobs.find(job => sameValue(job.identity, identity))
        if (!job || job.identity.operation.kind !== "retained-agreement" || job.permission.kind === "done") return { kind: "unavailable", reason: "stale" }
        const allowed = { kind: permission, generation: authority.generation, current: authority.current }
        const entry: ConsentRetainedAgreementJob =
          job.progress.kind === "terminal" ? { identity, progress: { kind: "terminal" }, permission: allowed } : { identity, progress: { kind: "accepted" }, permission: allowed }
        next = replaceRetained(ledger, entry)
      }
      const before = await v1Preflight(deps, observation)
      if (!before || !v1Authority(authority, before)) {
        if (!prefix.length) return { kind: "unavailable", reason: "stale" }
        uncertainty()
        return { ...progress(), kind: "failed", operation: "retained-v1-acceptance", stage, error: new Error("V1 authorization preflight is stale") }
      }
      const expected = { ...before.records, [consentJobsKey]: next }
      let write: AgreementWrite = { kind: "resolved" }
      try {
        await deps.set({ [consentJobsKey]: next })
      } catch (error) {
        write = { kind: "rejected", error }
      }
      let after: RetainedObservation | undefined
      try {
        after = await observeRetained(deps)
      } catch (error) {
        return uncertain({ ...progress(), kind: "unconfirmed", operation: "retained-v1-acceptance", stage, write, cause: "read-failed", error })
      }
      if (deps.stopped()) return uncertain({ ...progress(), kind: "unconfirmed", operation: "retained-v1-acceptance", stage, write, cause: "stopped" })
      if (!after || !sameValue(expected, after.records) || !sameValue(before.snapshot, after.snapshot) || !v1Authority(authority, after)) {
        if (write.kind === "rejected" && after && sameValue(before.records, after.records) && sameValue(before.snapshot, after.snapshot))
          return { ...progress(), kind: "failed", operation: "retained-v1-acceptance", stage, error: write.error, write }
        return uncertain({ ...progress(), kind: "unconfirmed", operation: "retained-v1-acceptance", stage, write, cause: "different" })
      }
      if (stage === "prepare") prefix = [{ stage: "prepare", write }]
      else if (prefix.length === 1) prefix = [prefix[0], { stage: "authorize", write }]
      observation = after
      ledger = next
    }
    if (prefix.length !== 2) return { kind: "unavailable", reason: "stale" }
    const permissionWrites = prefix
    let acceptance: RetainedV1RecoveryCompletion["result"]["acceptance"] = { kind: "already-present" }
    const occurrence = registration.kind === "registered" ? registration.occurrence : registration.expectedNext
    const identity = v1ReceiptIdentity(proposal, occurrence)
    const job: RetainedV1RecoveryJob = { deviceId: proposal.deviceId, occurrence, operation: { kind: "retained-v1-acceptance", proposal }, original: identity.original }
    if (selected.checkpoint === "v1" || registration.kind === "unregistered") {
      stage = "accept"
      if (registration.kind === "unregistered" && (ledger.next !== registration.expectedNext || ledger.next >= Number.MAX_SAFE_INTEGER))
        return { ...progress(), kind: "failed", operation: "retained-v1-acceptance", stage, error: new Error("V1 acceptance counter is stale") }
      const registered: ConsentRetainedV1Proposal = { descriptor: proposal, registration: { kind: "registered", occurrence } }
      const next: ConsentJobs =
        registration.kind === "registered"
          ? ledger
          : {
              ...ledger,
              next: occurrence + 1,
              retainedV1: registered,
              jobs: [...ledger.jobs, { identity, progress: { kind: "accepted" }, permission: { kind: "armed", generation: authority.generation, current: authority.current } }]
            }
      const permit: ExactRetainedV1AcceptancePermit = Object.freeze({ [exactRetainedV1Acceptance]: true })
      const binding: V1Binding = { view: selected, ...authority, deps, attempt, identity, observation, batch: freezeConsentValue({ interimConversion: proposal.accepted, [consentJobsKey]: next }) }
      v1Permits.set(permit, binding)
      let result: RetainedV1AcceptanceExecution
      try {
        result = await deps.executeRetainedV1Acceptance(permit)
      } finally {
        v1Permits.delete(permit)
      }
      if (result.kind === "failed") return { ...progress(), kind: "failed", operation: "retained-v1-acceptance", stage, error: result.write.error, write: result.write }
      if (result.kind === "unconfirmed") return uncertain({ ...progress(), ...result, operation: "retained-v1-acceptance" })
      if (result.kind !== "accepted") {
        uncertainty()
        return { ...progress(), kind: "failed", operation: "retained-v1-acceptance", stage, error: new Error(`V1 acceptance is unavailable: ${result.reason}`) }
      }
      observation = binding.observation
      registration = registered.registration
      acceptance = { kind: "confirmed", write: result.write }
    }
    const fresh = await v1Preflight(deps, observation)
    const currentView = fresh && retainedV1Selection(fresh.records, retainedLedgerFor(fresh.records, proposal.deviceId))
    if (
      !fresh ||
      !currentView ||
      currentView.registration.kind !== "registered" ||
      !sameValue(currentView.proposal, proposal) ||
      !v1Authority(authority, fresh) ||
      !v1SnapshotMatches(currentView, fresh.snapshot)
    ) {
      uncertainty()
      return {
        kind: "authorized-pending",
        job,
        reason: "executor",
        permissionWrites,
        acceptance,
        observation: { kind: "unavailable", reason: deps.stopped() ? "disposed" : "stale" },
        completionCheck: { kind: deps.stopped() ? "stopped" : "different" }
      }
    }
    const receiptPermit: ExactRetainedAgreementPermit = Object.freeze({ [exactRetainedAgreement]: true })
    const receiptBinding: RetainedBinding = { identity, ...authority, deps, observation: fresh }
    retainedPermits.set(receiptPermit, receiptBinding)
    let result: RetainedAgreementRecoveryExecution
    try {
      result = await deps.executeRetainedAgreement(receiptPermit)
    } finally {
      retainedPermits.delete(receiptPermit)
    }
    const pending = (completionCheck: Extract<RetainedAgreementRecoveryOutcome, { kind: "authorized-pending"; job: RetainedV1RecoveryJob }>["completionCheck"]): RetainedAgreementRecoveryOutcome => {
      if (completionCheck.kind !== "not-complete" || result.kind !== "failed") uncertainty()
      return { kind: "authorized-pending", job, reason: "executor", permissionWrites, acceptance, observation: result, completionCheck }
    }
    let after: RetainedObservation | undefined
    try {
      after = await v1Preflight(deps, receiptBinding.observation)
    } catch (error) {
      return pending({ kind: "read-failed", error })
    }
    if (deps.stopped()) return pending({ kind: "stopped" })
    if (!after || !v1Authority(authority, after)) return pending({ kind: "different" })
    const completed = parseConsentJobs(after.records[consentJobsKey])?.jobs.find(job => sameValue(job.identity, identity))
    if (
      result.kind !== "confirmed" ||
      completed?.permission.kind !== "done" ||
      completed.progress.kind !== "terminal" ||
      !sameValue(after.records[interimConversionKey], confirmedRecord(proposal.accepted))
    )
      return pending({ kind: "not-complete" })
    return {
      kind: "recovered",
      job: freezeConsentValue(job),
      completion: { operation: "retained-v1-acceptance", result: { kind: "confirmed", acceptance, receipt: result, activation: "held" } },
      permissionWrites,
      remaining: freezeConsentValue(classifyConsentWork(after.records))
    }
  } catch (error) {
    uncertainty()
    return { ...progress(), kind: "failed", operation: "retained-v1-acceptance", stage, error }
  } finally {
    attempt.live = false
  }
}
