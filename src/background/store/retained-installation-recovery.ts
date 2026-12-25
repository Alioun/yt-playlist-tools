import type { Origin } from "../../shared/contracts/results"
import type { JsonObject } from "../../shared/contracts/json"
import { freezeAgreement, type AgreementWrite } from "./consent-agreement"
import { readConsentDevice, freezeConsentValue, type Agreement, sameConsentValue as sameValue } from "./consent-withdrawal"
import { interimConversionKey, isInterimSourceKey, isInterimCanonicalKey } from "./interim-persistence"
import {
  readInterimInstallationHistory,
  recoveredRetainedInstallationDifference,
  type AcceptedRetainedInstallationV3,
  type InstalledRetainedInstallationV3,
  type InterimInstallationEffect
} from "./interim-installation"
import { readRetainedCheckpoint } from "./interim-checkpoint"
import {
  consentJobsKey,
  parseConsentJobs,
  retainedLedgerFor,
  installationIdentity,
  type RetainedInstallationJobIdentity,
  type RetainedInstallationDescriptor,
  type ConsentRetainedInstallationProposal,
  type ConsentJobs,
  type ConsentRetainedInstallationJob
} from "./consent-jobs"
import {
  classifyConsentWork,
  installationAcceptanceSnapshotMatches,
  installationSnapshotMatches,
  installedInstallation,
  installationSelection,
  installationAcceptanceSelection,
  type HeldWorkView,
  type RetainedInstallationRecoveryStage,
  type RetainedObservation,
  type RetainedInstallationView,
  type RetainedInstallationAcceptanceView
} from "./consent-work"
import type { RetainedObservers, RetainedCapture, PermissionPrefix, RetainedPermissionWrites } from "./retained-agreement-recovery"
import { isJsonObject } from "../../shared/contracts/json"

type UiOrigin = Extract<Origin, { kind: "ui" }>
type Declined = { readonly kind: "unavailable"; readonly reason: "stale" } | { readonly kind: "refused"; readonly reason: "not-agreed" }
type RetainedInstallationDependencies = RetainedObservers & {
  set(items: JsonObject): Promise<void>
  executeRetainedInstallation?(permit: ExactRetainedInstallationPermit): Promise<RetainedInstallationExecution>
  executeRetainedInstallationAcceptance?(permit: ExactRetainedInstallationAcceptancePermit): Promise<RetainedInstallationAcceptanceExecution>
}
type InstallationMutation = { readonly stage: RetainedInstallationRecoveryStage; readonly write: AgreementWrite }
type InstallationObservationFailure = { readonly kind: "different" | "stopped" } | { readonly kind: "read-failed"; readonly error: unknown }
export type RetainedInstallationExecution =
  | { readonly kind: "confirmed"; readonly original: Agreement; readonly current: Agreement; readonly activation: "held"; readonly mutations: readonly InstallationMutation[] }
  | { readonly kind: "unavailable"; readonly reason: "stale" | "disposed" | "consent-held"; readonly mutations: readonly InstallationMutation[] }
  | { readonly kind: "failed"; readonly stage: RetainedInstallationRecoveryStage; readonly write: Extract<AgreementWrite, { kind: "rejected" }>; readonly mutations: readonly InstallationMutation[] }
  | {
      readonly kind: "unconfirmed"
      readonly stage: RetainedInstallationRecoveryStage
      readonly write: AgreementWrite
      readonly observation: InstallationObservationFailure
      readonly mutations: readonly InstallationMutation[]
    }
type InstallationCompletionCheck = { readonly kind: "not-complete" | "different" | "stopped" } | { readonly kind: "read-failed"; readonly error: unknown }
type InstallationRecovered = {
  readonly kind: "recovered"
  readonly job: RetainedInstallationJobIdentity
  readonly completion: { readonly operation: "retained-installation"; readonly result: Extract<RetainedInstallationExecution, { kind: "confirmed" }> }
  readonly permissionWrites: RetainedPermissionWrites
  readonly remaining: readonly HeldWorkView[]
}
type InstallationAuthorizedPending = {
  readonly kind: "authorized-pending"
  readonly job: RetainedInstallationJobIdentity
  readonly reason: "executor"
  readonly observation: RetainedInstallationExecution
  readonly permissionWrites: RetainedPermissionWrites
  readonly completionCheck: InstallationCompletionCheck
}
type InstallationPermissionFault = {
  readonly job: RetainedInstallationJobIdentity
  readonly registration: "unregistered" | "registered"
  readonly confirmedPermissionWrites: PermissionPrefix
} & (
  | {
      readonly kind: "failed"
      readonly operation: "retained-installation"
      readonly stage: "prepare" | "authorize"
      readonly error: unknown
      readonly write?: Extract<AgreementWrite, { kind: "rejected" }>
    }
  | {
      readonly kind: "unconfirmed"
      readonly operation: "retained-installation"
      readonly stage: "prepare" | "authorize"
      readonly write: AgreementWrite
      readonly observation: InstallationObservationFailure
    }
)
export type RetainedInstallationAcceptanceJob = {
  readonly deviceId: string
  readonly occurrence: number
  readonly operation: { readonly kind: "retained-installation-acceptance"; readonly descriptor: RetainedInstallationDescriptor }
  readonly original: Agreement
}
type InstallationAcceptanceObservation = { readonly kind: "confirmed"; readonly write: AgreementWrite } | { readonly kind: "already-present" }
type InstallationAcceptanceRecovered = {
  readonly kind: "recovered"
  readonly job: RetainedInstallationAcceptanceJob
  readonly completion: {
    readonly operation: "retained-installation-acceptance"
    readonly result: {
      readonly kind: "confirmed"
      readonly acceptance: InstallationAcceptanceObservation
      readonly installation: Extract<RetainedInstallationExecution, { kind: "confirmed" }>
      readonly activation: "held"
    }
  }
  readonly permissionWrites: RetainedPermissionWrites
  readonly remaining: readonly HeldWorkView[]
}
type InstallationAcceptancePending = {
  readonly kind: "authorized-pending"
  readonly job: RetainedInstallationAcceptanceJob
  readonly reason: "executor"
  readonly observation: RetainedInstallationExecution
  readonly acceptance: InstallationAcceptanceObservation
  readonly permissionWrites: RetainedPermissionWrites
  readonly completionCheck: InstallationCompletionCheck
}
type InstallationDraftProgress = {
  readonly descriptor: RetainedInstallationDescriptor
  readonly registration: ConsentRetainedInstallationProposal["registration"]
  readonly confirmedPermissionWrites: PermissionPrefix
}
type InstallationAcceptanceFault = InstallationDraftProgress &
  (
    | {
        readonly kind: "failed"
        readonly operation: "retained-installation-acceptance"
        readonly stage: "prepare" | "authorize" | "accept"
        readonly error: unknown
        readonly write?: Extract<AgreementWrite, { kind: "rejected" }>
      }
    | {
        readonly kind: "unconfirmed"
        readonly operation: "retained-installation-acceptance"
        readonly stage: "prepare" | "authorize" | "accept"
        readonly write: AgreementWrite
        readonly observation: InstallationObservationFailure
      }
  )
export type RetainedInstallationRecoveryOutcome =
  | InstallationAcceptanceFault
  | InstallationAcceptanceRecovered
  | InstallationAcceptancePending
  | InstallationPermissionFault
  | InstallationRecovered
  | InstallationAuthorizedPending

function replaceInstallation(ledger: ConsentJobs, entry: ConsentRetainedInstallationJob): ConsentJobs {
  const index = ledger.jobs.findIndex(job => job.identity.occurrence === entry.identity.occurrence)
  return index < 0 ? { ...ledger, next: ledger.next + 1, jobs: [...ledger.jobs, entry] } : { ...ledger, jobs: ledger.jobs.map((job, position) => (position === index ? entry : job)) }
}
function installationBatch(effect: InterimInstallationEffect): JsonObject {
  const batch: JsonObject = Object.fromEntries([...effect.documents.map(x => [x.path, x.document]), ...effect.caches.map(x => [x.path, x.data])])
  if (effect.schema.kind === "set") batch.schema = effect.schema.value
  return batch
}
function installationExpected(before: RetainedObservation, records: JsonObject): RetainedObservation {
  return {
    records,
    revision: before.revision,
    snapshot: {
      ...before.snapshot,
      source: Object.fromEntries(Object.entries(records).filter(([key]) => isInterimSourceKey(key))),
      canonical: Object.fromEntries(Object.entries(records).filter(([key]) => isInterimCanonicalKey(key))),
      checkpoint: Object.hasOwn(records, interimConversionKey) ? { kind: "present", value: records[interimConversionKey]! } : { kind: "absent" }
    }
  }
}
async function installationObserve(deps: RetainedObservers, expected: RetainedObservation, afterWrite = false, unchanged?: RetainedObservation): Promise<RetainedObservation | undefined> {
  if (!deps.observeRetainedAgreement || deps.stopped()) return
  const revision = deps.revision()
  if (!afterWrite && revision !== expected.revision) return
  const first = await deps.observe()
  if (!sameValue(first, expected.records)) {
    if (!unchanged || !sameValue(first, unchanged.records) || revision !== unchanged.revision || deps.revision() !== revision) return
    expected = unchanged
  }
  const source = await deps.observeRetainedAgreement()
  if (!sameValue(source, expected.snapshot)) return
  const second = await deps.observe()
  if (!isJsonObject(second) || !source || !sameValue(second, expected.records)) return
  const observed = { records: freezeConsentValue(second), snapshot: freezeConsentValue(source), revision: deps.revision() }
  if (deps.stopped()) return
  if (afterWrite) return installationObserve(deps, observed)
  return observed.revision === revision ? observed : undefined
}
type InstallationAuthority = { readonly current: Agreement; readonly generation: number; readonly device: JsonObject }
type InstallationBindingBase = InstallationAuthority & {
  readonly origin: UiOrigin
  readonly identity: RetainedInstallationJobIdentity
  readonly deps: RetainedObservers
  readonly attempt: { live: boolean }
  observation: RetainedObservation
}
type InstallationBinding = InstallationBindingBase & ({ readonly kind: "accepted" } | { readonly kind: "terminal" })
const exactRetainedInstallation = Symbol("exact-retained-installation")
export type ExactRetainedInstallationPermit = { readonly [exactRetainedInstallation]: true }
const installationPermits = new WeakMap<ExactRetainedInstallationPermit, InstallationBinding>()
export type RetainedInstallationPorts = {
  setDocuments(effect: InterimInstallationEffect): Promise<void>
  setLedger(ledger: ConsentJobs): Promise<void>
  setInstalled(record: InstalledRetainedInstallationV3): Promise<void>
}
function installationAuthority(binding: InstallationAuthority, observed: RetainedObservation): boolean {
  const read = readConsentDevice(observed.records)
  return (
    read.kind === "supported" &&
    read.control?.state.kind === "agreed" &&
    read.control.generation === binding.generation &&
    sameValue(read.control.state.current, binding.current) &&
    sameValue(read.raw, binding.device)
  )
}
function installationJob(binding: InstallationBindingBase, observed: RetainedObservation): ConsentRetainedInstallationJob | undefined {
  if (!binding.attempt.live || binding.deps.stopped() || !installationAuthority(binding, observed)) return
  const ledger = parseConsentJobs(observed.records[consentJobsKey]),
    entry = ledger?.jobs.find(job => sameValue(job.identity, binding.identity))
  if (
    !entry ||
    entry.identity.operation.kind !== "retained-installation" ||
    entry.permission.kind === "held" ||
    entry.permission.kind === "prepared" ||
    (entry.permission.kind !== "done" && (entry.permission.generation !== binding.generation || !sameValue(entry.permission.current, binding.current)))
  )
    return
  const parsed = readRetainedCheckpoint(observed.records[interimConversionKey])
  if (parsed.kind !== "installation") return
  const view: RetainedInstallationView = {
    kind: "retained-installation",
    selection: { kind: "held-job-selection" },
    identity: binding.identity,
    registration: "registered",
    checkpoint: parsed.checkpoint.installation.kind,
    progress: entry.progress.kind,
    current: binding.current,
    stages: [],
    recoverability: "exact-retained-installation"
  }
  if (!installationSnapshotMatches(view, observed)) return
  if (entry.progress.kind === "accepted" && entry.permission.kind === "armed") return { identity: binding.identity, progress: { kind: "accepted" }, permission: entry.permission }
  if (entry.progress.kind === "terminal") return { identity: binding.identity, progress: { kind: "terminal" }, permission: entry.permission }
}
type InstallationSetResult =
  | { readonly kind: "confirmed"; readonly write: AgreementWrite; readonly after: RetainedObservation }
  | { readonly kind: "failed"; readonly write: Extract<AgreementWrite, { kind: "rejected" }> }
  | { readonly kind: "unconfirmed"; readonly write: AgreementWrite; readonly observation: InstallationObservationFailure }
async function installationSet(deps: RetainedObservers, before: RetainedObservation, batch: JsonObject, setter: () => Promise<void>): Promise<InstallationSetResult> {
  let write: AgreementWrite = { kind: "resolved" }
  try {
    await setter()
  } catch (error) {
    write = { kind: "rejected", error }
  }
  let after: RetainedObservation | undefined
  try {
    after = await installationObserve(deps, installationExpected(before, { ...before.records, ...batch }), true, write.kind === "rejected" ? before : undefined)
    if (deps.stopped()) return { kind: "unconfirmed", write, observation: { kind: "stopped" } }
    if (after && sameValue(after.records, { ...before.records, ...batch })) return { kind: "confirmed", write, after }
    if (after && write.kind === "rejected" && sameValue(after.records, before.records)) return { kind: "failed", write }
    return { kind: "unconfirmed", write, observation: { kind: "different" } }
  } catch (error) {
    return { kind: "unconfirmed", write, observation: deps.stopped() ? { kind: "stopped" } : { kind: "read-failed", error } }
  }
}
async function installationEffect(
  binding: InstallationBindingBase,
  stage: RetainedInstallationRecoveryStage,
  batch: JsonObject,
  setter: () => Promise<void>,
  mutations: InstallationMutation[]
): Promise<RetainedInstallationExecution | undefined> {
  let before: RetainedObservation | undefined
  try {
    before = await installationObserve(binding.deps, binding.observation)
  } catch {
    before = undefined
  }
  if (!before || !installationJob(binding, before)) return { kind: "unavailable", reason: binding.deps.stopped() ? "disposed" : "stale", mutations }
  if (!binding.attempt.live || binding.deps.stopped() || before.revision !== binding.deps.revision()) return { kind: "unavailable", reason: "disposed", mutations }
  const result = await installationSet(binding.deps, before, batch, setter)
  if (result.kind !== "confirmed") return { ...result, stage, mutations }
  if (binding.deps.stopped()) return { kind: "unconfirmed", stage, write: result.write, observation: { kind: "stopped" }, mutations }
  if (!installationJob(binding, result.after)) return { kind: "unconfirmed", stage, write: result.write, observation: { kind: "different" }, mutations }
  binding.observation = result.after
  mutations.push({ stage, write: result.write })
}
async function installationTerminal(
  binding: InstallationBindingBase & { readonly kind: "terminal" },
  ports: Pick<RetainedInstallationPorts, "setLedger" | "setInstalled">,
  mutations: InstallationMutation[]
): Promise<RetainedInstallationExecution> {
  for (const stage of ["retire", "record", "done"] as const) {
    const before = binding.observation,
      job = installationJob(binding, before),
      ledger = retainedLedgerFor(before.records, binding.identity.deviceId)
    if (!job || job.progress.kind !== "terminal" || !ledger) return { kind: "unavailable", reason: "stale", mutations }
    const installed = installedInstallation(binding.identity.operation.record)
    if (stage === "retire" && job.permission.kind === "retiring") continue
    if (stage === "record" && sameValue(before.records[interimConversionKey], installed)) continue
    if (stage !== "retire" && job.permission.kind !== "retiring") return { kind: "unavailable", reason: "stale", mutations }
    if (stage === "done" && !sameValue(before.records[interimConversionKey], installed)) return { kind: "unavailable", reason: "stale", mutations }
    const next: ConsentRetainedInstallationJob = {
      identity: binding.identity,
      progress: { kind: "terminal" },
      permission: stage === "done" ? { kind: "done" } : { kind: "retiring", generation: binding.generation, current: binding.current }
    }
    const nextLedger = replaceInstallation(ledger, next)
    const batch: JsonObject = stage === "record" ? { [interimConversionKey]: installed } : { [consentJobsKey]: nextLedger }
    const failure = await installationEffect(binding, stage, batch, () => (stage === "record" ? ports.setInstalled(installed) : ports.setLedger(nextLedger)), mutations)
    if (failure) return failure
  }
  return { kind: "confirmed", original: binding.identity.original, current: binding.current, activation: "held", mutations }
}
export async function executeExactRetainedInstallation(permit: ExactRetainedInstallationPermit, ports: RetainedInstallationPorts): Promise<RetainedInstallationExecution> {
  const binding = installationPermits.get(permit)
  installationPermits.delete(permit)
  if (!binding || !binding.attempt.live) return { kind: "unavailable", reason: "stale", mutations: [] }
  const mutations: InstallationMutation[] = []
  try {
    if (binding.kind === "terminal") return await installationTerminal(binding, { setLedger: ports.setLedger, setInstalled: ports.setInstalled }, mutations)
    const batch = installationBatch(binding.identity.operation.effect)
    if (!Object.entries(batch).every(([key, value]) => Object.hasOwn(binding.observation.records, key) && sameValue(binding.observation.records[key], value))) {
      const failed = await installationEffect(binding, "documents", batch, () => ports.setDocuments(binding.identity.operation.effect), mutations)
      if (failed) return failed
    }
    const before = binding.observation,
      ledger = retainedLedgerFor(before.records, binding.identity.deviceId)
    const parsed = readRetainedCheckpoint(before.records[interimConversionKey]),
      history = readInterimInstallationHistory(before.records)
    if (
      !ledger ||
      parsed.kind !== "installation" ||
      parsed.checkpoint.installation.kind !== "accepted" ||
      history.kind !== "history" ||
      recoveredRetainedInstallationDifference({
        accepted: { ...parsed.checkpoint, installation: parsed.checkpoint.installation },
        effect: binding.identity.operation.effect,
        current: before.snapshot,
        history: history.history,
        agreement: binding.current,
        expected: { checkpoint: "accepted", progress: "terminal" }
      })
    )
      return { kind: "unavailable", reason: "stale", mutations }
    const next = replaceInstallation(ledger, { identity: binding.identity, progress: { kind: "terminal" }, permission: { kind: "retiring", generation: binding.generation, current: binding.current } })
    const failed = await installationEffect(binding, "retire", { [consentJobsKey]: next }, () => ports.setLedger(next), mutations)
    if (failed) return failed
    const terminal: InstallationBindingBase & { readonly kind: "terminal" } = { ...binding, kind: "terminal" }
    const result = await installationTerminal(terminal, { setLedger: ports.setLedger, setInstalled: ports.setInstalled }, mutations)
    binding.observation = terminal.observation
    return result
  } finally {
    installationPermits.delete(permit)
  }
}
export async function recoverInstallation(
  deps: RetainedInstallationDependencies,
  origin: UiOrigin,
  capture: RetainedCapture,
  selected: RetainedInstallationView,
  uncertainty: () => void
): Promise<RetainedInstallationRecoveryOutcome | Declined> {
  const identity = selected.identity,
    attempt = { live: true }
  let stage: "prepare" | "authorize" = "prepare",
    prefix: PermissionPrefix = [],
    registration = selected.registration
  const progress = () => ({ job: identity, registration, confirmedPermissionWrites: prefix })
  try {
    if (!deps.executeRetainedInstallation || !capture.retained || !sameValue(origin, capture.origin) || capture.revision !== deps.revision()) return { kind: "unavailable", reason: "stale" }
    let observation = await installationObserve(deps, capture.retained)
    if (!observation || !sameValue(observation.records, capture.records) || !installationSnapshotMatches(selected, observation)) return { kind: "unavailable", reason: "stale" }
    const read = readConsentDevice(observation.records)
    if (read.kind !== "supported" || !read.control || read.control.state.kind !== "agreed" || !read.device.consent) return { kind: "refused", reason: "not-agreed" }
    const authority: InstallationAuthority = { current: read.device.consent, generation: read.control.generation, device: read.raw }
    let ledger = retainedLedgerFor(observation.records, read.device.id)
    const again = installationSelection(observation.records, ledger)
    if (!ledger || !again || !sameValue(again.identity, identity) || again.progress !== selected.progress || again.registration !== registration) return { kind: "unavailable", reason: "stale" }
    for (const permission of ["prepared", "armed"] as const) {
      stage = permission === "prepared" ? "prepare" : "authorize"
      const entry: ConsentRetainedInstallationJob =
        selected.progress === "terminal"
          ? { identity, progress: { kind: "terminal" }, permission: { kind: permission, generation: authority.generation, current: authority.current } }
          : { identity, progress: { kind: "accepted" }, permission: { kind: permission, generation: authority.generation, current: authority.current } }
      const next = replaceInstallation(ledger, entry),
        before = await installationObserve(deps, observation)
      if (!before || !installationAuthority(authority, before)) {
        if (!prefix.length) return { kind: "unavailable", reason: "stale" }
        uncertainty()
        return { ...progress(), kind: "failed", operation: "retained-installation", stage, error: new Error("Installation authorization preflight is stale") }
      }
      const result = await installationSet(deps, before, { [consentJobsKey]: next }, () => deps.set({ [consentJobsKey]: next }))
      if (result.kind === "failed") return { ...progress(), kind: "failed", operation: "retained-installation", stage, write: result.write, error: result.write.error }
      if (result.kind === "unconfirmed") {
        uncertainty()
        return { ...progress(), ...result, operation: "retained-installation", stage }
      }
      if (!installationAuthority(authority, result.after) || !installationSnapshotMatches(selected, result.after)) {
        uncertainty()
        return { ...progress(), kind: "unconfirmed", operation: "retained-installation", stage, write: result.write, observation: { kind: "different" } }
      }
      registration = "registered"
      if (stage === "prepare") prefix = [{ stage: "prepare", write: result.write }]
      else if (prefix.length === 1) prefix = [prefix[0], { stage: "authorize", write: result.write }]
      observation = result.after
      ledger = next
    }
    if (prefix.length !== 2) return { kind: "unavailable", reason: "stale" }
    const permissionWrites = prefix,
      permit: ExactRetainedInstallationPermit = Object.freeze({ [exactRetainedInstallation]: true })
    const binding: InstallationBinding = { ...authority, origin: freezeAgreement(origin), identity, deps, observation, attempt, kind: selected.progress }
    installationPermits.set(permit, binding)
    let result: RetainedInstallationExecution
    try {
      result = await deps.executeRetainedInstallation(permit)
    } finally {
      installationPermits.delete(permit)
    }
    const pending = (completionCheck: InstallationCompletionCheck): InstallationAuthorizedPending => {
      if (result.kind !== "failed" || completionCheck.kind !== "not-complete") uncertainty()
      return { kind: "authorized-pending", job: identity, reason: "executor", observation: result, permissionWrites, completionCheck }
    }
    let after: RetainedObservation | undefined
    try {
      after = await installationObserve(deps, binding.observation)
    } catch (error) {
      return pending({ kind: "read-failed", error })
    }
    if (deps.stopped()) return pending({ kind: "stopped" })
    if (!after || !installationAuthority(authority, after)) return pending({ kind: "different" })
    const completed = installationJob(binding, after)
    if (
      result.kind !== "confirmed" ||
      completed?.permission.kind !== "done" ||
      completed.progress.kind !== "terminal" ||
      !sameValue(after.records[interimConversionKey], installedInstallation(identity.operation.record))
    )
      return pending({ kind: "not-complete" })
    return {
      kind: "recovered",
      job: freezeConsentValue(identity),
      completion: { operation: "retained-installation", result },
      permissionWrites,
      remaining: freezeConsentValue(classifyConsentWork(after.records))
    }
  } catch (error) {
    if (prefix.length) uncertainty()
    return { ...progress(), kind: "failed", operation: "retained-installation", stage, error }
  } finally {
    attempt.live = false
  }
}

const exactRetainedInstallationAcceptance = Symbol("exact-retained-installation-acceptance")
export type ExactRetainedInstallationAcceptancePermit = { readonly [exactRetainedInstallationAcceptance]: true }
export type RetainedInstallationAcceptanceBatch = { readonly interimConversion: AcceptedRetainedInstallationV3; readonly "consent:jobs": ConsentJobs }
export type RetainedInstallationAcceptancePorts = { setAccepted(batch: RetainedInstallationAcceptanceBatch): Promise<void> }
export type RetainedInstallationAcceptanceExecution =
  | { readonly kind: "accepted"; readonly identity: RetainedInstallationJobIdentity; readonly write: AgreementWrite }
  | { readonly kind: "unavailable"; readonly reason: "stale" | "disposed" | "consent-held" }
  | { readonly kind: "failed"; readonly stage: "accept"; readonly write: Extract<AgreementWrite, { kind: "rejected" }> }
  | { readonly kind: "unconfirmed"; readonly stage: "accept"; readonly write: AgreementWrite; readonly observation: InstallationObservationFailure }
type InstallationAcceptanceBinding = InstallationAuthority & {
  readonly view: RetainedInstallationAcceptanceView
  readonly origin: UiOrigin
  readonly identity: RetainedInstallationJobIdentity
  readonly deps: RetainedObservers
  readonly attempt: { live: boolean }
  readonly batch: RetainedInstallationAcceptanceBatch
  observation: RetainedObservation
}
const installationAcceptancePermits = new WeakMap<ExactRetainedInstallationAcceptancePermit, InstallationAcceptanceBinding>()
export async function executeExactRetainedInstallationAcceptance(
  permit: ExactRetainedInstallationAcceptancePermit,
  ports: RetainedInstallationAcceptancePorts
): Promise<RetainedInstallationAcceptanceExecution> {
  const binding = installationAcceptancePermits.get(permit)
  installationAcceptancePermits.delete(permit)
  if (!binding || !binding.attempt.live) return { kind: "unavailable", reason: "stale" }
  try {
    const before = await installationObserve(binding.deps, binding.observation)
    if (!before) return { kind: "unavailable", reason: binding.deps.stopped() ? "disposed" : "stale" }
    const ledger = retainedLedgerFor(before.records, binding.identity.deviceId),
      proposal = ledger?.retainedInstallation
    const selected = installationAcceptanceSelection(before.records, ledger)
    if (
      !ledger ||
      !proposal ||
      !selected ||
      !sameValue(selected.descriptor, binding.view.descriptor) ||
      !sameValue(selected.registration, binding.view.registration) ||
      !installationAuthority(binding, before) ||
      !installationAcceptanceSnapshotMatches(selected, before)
    )
      return { kind: "unavailable", reason: "consent-held" }
    const job = ledger.jobs.find(job => sameValue(job.identity, binding.identity))
    const permission = "permission" in proposal ? proposal.permission : job?.permission
    if (!permission || permission.kind !== "armed" || permission.generation !== binding.generation || !sameValue(permission.current, binding.current)) return { kind: "unavailable", reason: "stale" }
    if (!binding.attempt.live || binding.deps.stopped() || binding.deps.revision() !== before.revision) return { kind: "unavailable", reason: "disposed" }
    const result = await installationSet(binding.deps, before, agreementJsonBatch(binding.batch), () => ports.setAccepted(binding.batch))
    if (result.kind !== "confirmed") return { ...result, stage: "accept" }
    const acceptedView: RetainedInstallationAcceptanceView = { ...selected, checkpoint: "accepted", registration: { kind: "registered", occurrence: binding.identity.occurrence } }
    if (!installationAuthority(binding, result.after) || !installationAcceptanceSnapshotMatches(acceptedView, result.after))
      return { kind: "unconfirmed", stage: "accept", write: result.write, observation: { kind: "different" } }
    binding.observation = result.after
    return { kind: "accepted", identity: binding.identity, write: result.write }
  } finally {
    installationAcceptancePermits.delete(permit)
  }
}
function agreementJsonBatch(batch: RetainedInstallationAcceptanceBatch): JsonObject {
  if (!isJsonObject(batch)) throw new Error("Invalid installation acceptance batch")
  return batch
}
export async function recoverInstallationAcceptance(
  deps: RetainedInstallationDependencies,
  origin: UiOrigin,
  capture: RetainedCapture,
  selected: RetainedInstallationAcceptanceView,
  uncertainty: () => void
): Promise<RetainedInstallationRecoveryOutcome | Declined> {
  const descriptor = selected.descriptor,
    attempt = { live: true }
  let registration = selected.registration,
    prefix: PermissionPrefix = [],
    stage: "prepare" | "authorize" | "accept" = "prepare"
  const progress = (): InstallationDraftProgress => ({ descriptor, registration, confirmedPermissionWrites: prefix })
  try {
    if (!deps.executeRetainedInstallation || !deps.executeRetainedInstallationAcceptance || !capture.retained || !sameValue(origin, capture.origin) || capture.revision !== deps.revision())
      return { kind: "unavailable", reason: "stale" }
    let observation = await installationObserve(deps, capture.retained)
    if (!observation || !sameValue(observation.records, capture.records) || !installationAcceptanceSnapshotMatches(selected, observation)) return { kind: "unavailable", reason: "stale" }
    const read = readConsentDevice(observation.records)
    if (read.kind !== "supported" || !read.control || read.control.state.kind !== "agreed" || !read.device.consent) return { kind: "refused", reason: "not-agreed" }
    const authority: InstallationAuthority = { current: read.device.consent, generation: read.control.generation, device: read.raw }
    let ledger = retainedLedgerFor(observation.records, read.device.id)
    const again = installationAcceptanceSelection(observation.records, ledger)
    if (!ledger || !again || !sameValue(again.descriptor, descriptor) || !sameValue(again.registration, registration)) return { kind: "unavailable", reason: "stale" }
    const occurrence = registration.kind === "registered" ? registration.occurrence : registration.expectedNext
    const identity = installationIdentity(descriptor, occurrence)
    for (const permission of ["prepared", "armed"] as const) {
      stage = permission === "prepared" ? "prepare" : "authorize"
      const allowed = { kind: permission, generation: authority.generation, current: authority.current }
      let next: ConsentJobs
      if (registration.kind === "unregistered") next = { ...ledger, retainedInstallation: { descriptor, registration, permission: allowed } }
      else {
        const job = ledger.jobs.find(job => sameValue(job.identity, identity))
        if (!job || job.permission.kind === "done") return { kind: "unavailable", reason: "stale" }
        next = replaceInstallation(
          ledger,
          job.progress.kind === "terminal" ? { identity, progress: { kind: "terminal" }, permission: allowed } : { identity, progress: { kind: "accepted" }, permission: allowed }
        )
      }
      const before = await installationObserve(deps, observation)
      if (!before || !installationAuthority(authority, before)) {
        if (!prefix.length) return { kind: "unavailable", reason: "stale" }
        uncertainty()
        return { ...progress(), kind: "failed", operation: "retained-installation-acceptance", stage, error: new Error("Installation acceptance preflight is stale") }
      }
      const result = await installationSet(deps, before, { [consentJobsKey]: next }, () => deps.set({ [consentJobsKey]: next }))
      if (result.kind === "failed") return { ...progress(), kind: "failed", operation: "retained-installation-acceptance", stage, write: result.write, error: result.write.error }
      if (result.kind === "unconfirmed") {
        uncertainty()
        return { ...progress(), ...result, operation: "retained-installation-acceptance", stage }
      }
      if (!installationAuthority(authority, result.after) || !installationAcceptanceSnapshotMatches(selected, result.after)) {
        uncertainty()
        return { ...progress(), kind: "unconfirmed", operation: "retained-installation-acceptance", stage, write: result.write, observation: { kind: "different" } }
      }
      if (stage === "prepare") prefix = [{ stage: "prepare", write: result.write }]
      else if (prefix.length === 1) prefix = [prefix[0], { stage: "authorize", write: result.write }]
      observation = result.after
      ledger = next
    }
    if (prefix.length !== 2) return { kind: "unavailable", reason: "stale" }
    const permissionWrites = prefix
    let acceptance: InstallationAcceptanceObservation = { kind: "already-present" }
    if (selected.checkpoint === "agreed" || registration.kind === "unregistered") {
      stage = "accept"
      if (registration.kind === "unregistered" && (ledger.next !== registration.expectedNext || ledger.next >= Number.MAX_SAFE_INTEGER))
        return { ...progress(), kind: "failed", operation: "retained-installation-acceptance", stage, error: new Error("Installation acceptance counter is stale") }
      const registered: ConsentRetainedInstallationProposal = { descriptor, registration: { kind: "registered", occurrence } }
      const next: ConsentJobs =
        registration.kind === "registered"
          ? ledger
          : {
              ...ledger,
              next: occurrence + 1,
              retainedInstallation: registered,
              jobs: [...ledger.jobs, { identity, progress: { kind: "accepted" }, permission: { kind: "armed", generation: authority.generation, current: authority.current } }]
            }
      const permit: ExactRetainedInstallationAcceptancePermit = Object.freeze({ [exactRetainedInstallationAcceptance]: true })
      const binding: InstallationAcceptanceBinding = {
        view: { ...selected, registration },
        origin: freezeAgreement(origin),
        ...authority,
        deps,
        attempt,
        identity,
        observation,
        batch: freezeConsentValue({ interimConversion: descriptor.accepted, [consentJobsKey]: next })
      }
      installationAcceptancePermits.set(permit, binding)
      let result: RetainedInstallationAcceptanceExecution
      try {
        result = await deps.executeRetainedInstallationAcceptance(permit)
      } finally {
        installationAcceptancePermits.delete(permit)
      }
      if (result.kind === "failed") return { ...progress(), kind: "failed", operation: "retained-installation-acceptance", stage, error: result.write.error, write: result.write }
      if (result.kind === "unconfirmed") {
        uncertainty()
        return { ...progress(), ...result, operation: "retained-installation-acceptance" }
      }
      if (result.kind !== "accepted") {
        uncertainty()
        return { ...progress(), kind: "failed", operation: "retained-installation-acceptance", stage, error: new Error(`Installation acceptance is unavailable: ${result.reason}`) }
      }
      observation = binding.observation
      registration = registered.registration
      acceptance = { kind: "confirmed", write: result.write }
    }
    const job: RetainedInstallationAcceptanceJob = { deviceId: descriptor.deviceId, occurrence, operation: { kind: "retained-installation-acceptance", descriptor }, original: identity.original }
    const fresh = await installationObserve(deps, observation)
    const entry = fresh && retainedLedgerFor(fresh.records, descriptor.deviceId)?.jobs.find(job => sameValue(job.identity, identity))
    if (!fresh || !entry || entry.identity.operation.kind !== "retained-installation" || !installationAuthority(authority, fresh)) {
      uncertainty()
      return {
        kind: "authorized-pending",
        job,
        reason: "executor",
        permissionWrites,
        acceptance,
        observation: { kind: "unavailable", reason: deps.stopped() ? "disposed" : "stale", mutations: [] },
        completionCheck: { kind: deps.stopped() ? "stopped" : "different" }
      }
    }
    const permit: ExactRetainedInstallationPermit = Object.freeze({ [exactRetainedInstallation]: true })
    const binding: InstallationBinding = { ...authority, origin: freezeAgreement(origin), identity, deps, observation: fresh, attempt, kind: entry.progress.kind }
    if (!installationJob(binding, fresh)) {
      uncertainty()
      return { kind: "unavailable", reason: "stale" }
    }
    installationPermits.set(permit, binding)
    let result: RetainedInstallationExecution
    try {
      result = await deps.executeRetainedInstallation(permit)
    } finally {
      installationPermits.delete(permit)
    }
    const pending = (completionCheck: InstallationCompletionCheck): InstallationAcceptancePending => {
      if (result.kind !== "failed" || completionCheck.kind !== "not-complete") uncertainty()
      return { kind: "authorized-pending", job, reason: "executor", observation: result, acceptance, permissionWrites, completionCheck }
    }
    let after: RetainedObservation | undefined
    try {
      after = await installationObserve(deps, binding.observation)
    } catch (error) {
      return pending({ kind: "read-failed", error })
    }
    if (deps.stopped()) return pending({ kind: "stopped" })
    if (!after || !installationAuthority(authority, after)) return pending({ kind: "different" })
    const completed = installationJob(binding, after)
    if (
      result.kind !== "confirmed" ||
      completed?.permission.kind !== "done" ||
      completed.progress.kind !== "terminal" ||
      !sameValue(after.records[interimConversionKey], installedInstallation(descriptor.accepted))
    )
      return pending({ kind: "not-complete" })
    return {
      kind: "recovered",
      job: freezeConsentValue(job),
      completion: { operation: "retained-installation-acceptance", result: { kind: "confirmed", acceptance, installation: result, activation: "held" } },
      permissionWrites,
      remaining: freezeConsentValue(classifyConsentWork(after.records))
    }
  } catch (error) {
    if (prefix.length) uncertainty()
    return { ...progress(), kind: "failed", operation: "retained-installation-acceptance", stage, error }
  } finally {
    attempt.live = false
  }
}
