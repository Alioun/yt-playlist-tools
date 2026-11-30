import { keySettingsProgressKey, readKeySettingsProgress } from "./key-settings-progress"
import { featureProgressKey, readFeatureProgress } from "./feature-settings-progress"
import type { LocalSettingsWriteResult } from "./settings-transaction"
import type { Origin } from "../../shared/contracts/results"
import type { JsonObject } from "../../shared/contracts/json"
import { freezeAgreement, agreementOrigin, type AgreementWrite } from "./consent-agreement"
import { consentObject, readConsentDevice, freezeConsentValue, type Agreement, sameConsentValue as sameValue } from "./consent-withdrawal"
import type { RemovalResult } from "./account-removal-execution"
import { sameSyncJson } from "./sync-write-admission"
import { receivedResetKey, type ReceivedResetResult } from "./sync-reset-receive"
import { interimConversionKey, isInterimSourceKey, isInterimCanonicalKey, type InterimPersistenceSnapshot } from "./interim-persistence"
import {
  readInterimInstallationHistory,
  recoveredRetainedInstallationDifference,
  type AcceptedRetainedInstallationV3,
  type InstalledRetainedInstallationV3,
  type InterimInstallationEffect
} from "./interim-installation"
import {
  createWithdrawnFilterRecovery,
  createWithdrawnPlaylistRecovery,
  type ExactRetainedFilterPermit,
  type RetainedFilterExecution,
  type ExactRetainedPlaylistPermit,
  type RetainedPlaylistExecution
} from "./withdrawn-document-recovery"
import type { ObservationFailure } from "./withdrawn-document-observation"
import type { RecoveryHost } from "./interim-recovery-execution"
import { recoverSettingsImport, type ExactSettingsImportPermit, type ImportRecoveryOutcome } from "./settings-import-recovery"
import type { SettingsImportResult } from "./settings-import-execution"
import { settingsImportKey } from "./settings-import-persistence"
import { parsePendingAccountRemoval, pendingAccountRemovalKey } from "./account-removal-record"
import { readRetainedCheckpoint } from "./interim-checkpoint"
import type { RetainedFilterJobIdentity, RetainedPlaylistJobIdentity } from "./withdrawn-document-record"
import {
  jobsFor,
  consentJobsKey,
  parseConsentJobs,
  retainedLedgerFor,
  installationIdentity,
  type RetainedInstallationJobIdentity,
  type RetainedInstallationDescriptor,
  type ConsentRetainedInstallationProposal,
  type RemovalJobIdentity,
  type ConsentJobs,
  type ConsentRemovalJob,
  type Permission,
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
  type HeldJobSelection,
  type RetainedInstallationView,
  type RetainedInstallationAcceptanceView
} from "./consent-work"
import {
  observeRetained,
  v1SnapshotMatches,
  retainedHistoryMatches,
  recoverRetained,
  recoverRetainedV1,
  type ExactRetainedAgreementPermit,
  type RetainedAgreementRecoveryExecution,
  type ExactRetainedV1AcceptancePermit,
  type RetainedV1AcceptanceExecution,
  type RetainedAgreementRecoveryOutcome,
  type RetainedObservers,
  type RetainedPermissionWrites,
  type PermissionPrefix
} from "./retained-agreement-recovery"

type UiOrigin = Extract<Origin, { kind: "ui" }>
export type WithdrawnWorkReview = { readonly kind: "withdrawn-work-review" }
export type HeldWorkRead =
  | { readonly kind: "none" }
  | { readonly kind: "held"; readonly review: WithdrawnWorkReview; readonly work: readonly HeldWorkView[]; readonly consent: Agreement | null }
  | { readonly kind: "unavailable"; readonly reason: "disposed" | "startup" | "stale" | "newer-layout" | "invalid-origin" }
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
export type ExactRecoveryResult =
  | {
      readonly kind: "recovered"
      readonly job: { readonly kind: "sync-reset"; readonly id: string }
      readonly completion: { readonly operation: "sync-reset"; readonly result: Extract<ReceivedResetResult, { kind: "reset-received" }> }
      readonly remaining: readonly HeldWorkView[]
    }
  | { readonly kind: "sync-reset-held"; readonly result: ReceivedResetResult }
  | { readonly kind: "key-settings-recovered"; readonly original: Agreement; readonly remaining: readonly HeldWorkView[] }
  | { readonly kind: "key-settings-pending"; readonly original: Agreement; readonly result: LocalSettingsWriteResult }
  | { readonly kind: "feature-settings-recovered"; readonly original: Agreement; readonly remaining: readonly HeldWorkView[] }
  | { readonly kind: "feature-settings-pending"; readonly original: Agreement; readonly result: LocalSettingsWriteResult }
  | ImportRecoveryOutcome
  | {
      readonly kind: "recovered"
      readonly job: RetainedFilterJobIdentity
      readonly completion: { readonly operation: "retained-filter-replacement"; readonly result: Extract<RetainedFilterExecution, { kind: "confirmed" }> }
      readonly remaining: readonly HeldWorkView[]
    }
  | {
      readonly kind: "authorized-pending"
      readonly job: RetainedFilterJobIdentity
      readonly reason: "executor"
      readonly observation: RetainedFilterExecution
      readonly completionCheck: ObservationFailure | { readonly kind: "not-complete" }
    }
  | {
      readonly kind: "recovered"
      readonly job: RetainedPlaylistJobIdentity
      readonly completion: { readonly operation: "retained-playlist-restore"; readonly result: Extract<RetainedPlaylistExecution, { kind: "confirmed" }> }
      readonly remaining: readonly HeldWorkView[]
    }
  | {
      readonly kind: "authorized-pending"
      readonly job: RetainedPlaylistJobIdentity
      readonly reason: "executor"
      readonly observation: RetainedPlaylistExecution
      readonly completionCheck: ObservationFailure | { readonly kind: "not-complete" }
    }
  | InstallationAcceptanceFault
  | InstallationAcceptanceRecovered
  | InstallationAcceptancePending
  | InstallationPermissionFault
  | InstallationRecovered
  | InstallationAuthorizedPending
  | RetainedAgreementRecoveryOutcome
  | {
      readonly kind: "recovered"
      readonly job: RemovalJobIdentity
      readonly completion: { readonly operation: "account-removal"; readonly result: Extract<RemovalResult, { kind: "committed" | "unchanged" }> }
      readonly remaining: readonly HeldWorkView[]
    }
  | { readonly kind: "authorized-pending"; readonly job: RemovalJobIdentity; readonly reason: "executor"; readonly observation: RemovalResult }
  | { readonly kind: "refused"; readonly reason: "not-agreed" | "private" | "invalid-origin" | "invalid-input" }
  | { readonly kind: "unavailable"; readonly reason: "unsupported-recovery" | "stale" | "not-held" | "newer-layout" | "disposed" | "startup" }
  | { readonly kind: "failed"; readonly stage: "prepare" | "authorize"; readonly error: unknown }
  | { readonly kind: "unconfirmed"; readonly stage: "prepare" | "authorize"; readonly write: AgreementWrite; readonly cause: "different" | "read-failed" | "stopped" }

function replace(ledger: ConsentJobs, entry: ConsentRemovalJob): ConsentJobs {
  return { ...ledger, jobs: [...ledger.jobs.filter(job => job.identity.occurrence !== entry.identity.occurrence), entry].sort((a, b) => a.identity.occurrence - b.identity.occurrence) }
}
export function acceptedRemovalLedger(records: JsonObject, raw: JsonObject): JsonObject | undefined {
  if (!Object.hasOwn(records, "consent:state")) return {}
  const read = readConsentDevice(records),
    parsed = parsePendingAccountRemoval(raw)
  if (read.kind !== "supported" || !read.control || read.control.state.kind !== "agreed" || !parsed) return
  const ledger = jobsFor(records, read.device.id)
  if (!ledger || ledger.next >= Number.MAX_SAFE_INTEGER) return
  const identity: RemovalJobIdentity = { deviceId: read.device.id, occurrence: ledger.next, operation: { kind: "account-removal", record: parsed.raw }, original: parsed.record.consent }
  return { [consentJobsKey]: { ...ledger, next: ledger.next + 1, jobs: [...ledger.jobs, { identity, progress: { kind: "accepted" }, permission: { kind: "held" } }] } }
}

const exactRemoval = Symbol("exact-removal")
export type ExactRemovalPermit = { readonly [exactRemoval]: true }
type Binding = { readonly job: ConsentRemovalJob; readonly generation: number; readonly current: Agreement; readonly device: JsonObject }
const permits = new WeakMap<ExactRemovalPermit, Binding>()
export function selectedRetiringRemoval(permit: ExactRemovalPermit | undefined, records: JsonObject): JsonObject | undefined {
  if (!permit) return
  const binding = permits.get(permit)
  if (!binding) return
  const raw = binding.job.identity.operation.record
  const ledger = parseConsentJobs(records[consentJobsKey])
  return ledger?.jobs.some(
    job =>
      job.identity.operation.kind === "account-removal" &&
      job.identity.occurrence === binding.job.identity.occurrence &&
      job.progress.kind === "terminal" &&
      (job.permission.kind === "retiring" || job.permission.kind === "armed")
  ) && permitsExactRemoval(permit, records, raw)
    ? raw
    : undefined
}
export function permitsExactRemoval(permit: ExactRemovalPermit | undefined, records: JsonObject, raw: JsonObject): boolean {
  if (!permit) return false
  const binding = permits.get(permit),
    read = readConsentDevice(records)
  if (
    !binding ||
    read.kind !== "supported" ||
    !read.control ||
    read.control.state.kind !== "agreed" ||
    read.control.generation !== binding.generation ||
    !sameSyncJson(read.control.state.current, binding.current)
  )
    return false
  const ledger = jobsFor(records, read.device.id),
    entry = ledger?.jobs.find(job => job.identity.occurrence === binding.job.identity.occurrence)
  if (
    !entry ||
    entry.identity.operation.kind !== "account-removal" ||
    (entry.permission.kind !== "armed" && entry.permission.kind !== "retiring" && entry.permission.kind !== "done") ||
    (entry.permission.kind !== "done" && (entry.permission.generation !== binding.generation || !sameSyncJson(entry.permission.current, binding.current))) ||
    !sameSyncJson(entry.identity, binding.job.identity) ||
    !sameSyncJson(raw, entry.identity.operation.record)
  )
    return false
  return sameSyncJson(binding.device, read.raw)
}
export function removalRetirementLedger(records: JsonObject, raw: JsonObject, stage: "retiring" | "done", permit?: ExactRemovalPermit): JsonObject | undefined {
  if (!Object.hasOwn(records, "consent:state")) return {}
  const read = readConsentDevice(records)
  if (read.kind !== "supported" || !read.control || read.control.state.kind !== "agreed") return
  const ledger = jobsFor(records, read.device.id)
  if (!ledger) return
  const entry = [...ledger.jobs].reverse().find(job => job.identity.operation.kind === "account-removal" && job.permission.kind !== "done" && sameSyncJson(job.identity.operation.record, raw))
  if (!entry || entry.identity.operation.kind !== "account-removal" || (permit && !permitsExactRemoval(permit, records, raw))) return
  if (stage === "done" && entry.permission.kind !== "retiring") return
  const permission: Permission = stage === "done" ? { kind: "done" } : { kind: "retiring", generation: read.control.generation, current: read.control.state.current }
  return { [consentJobsKey]: replace(ledger, { ...entry, identity: { ...entry.identity, operation: entry.identity.operation }, progress: { kind: "terminal" }, permission }) }
}

type Capture = {
  readonly origin: UiOrigin
  readonly records: JsonObject
  readonly revision: number
  readonly work: readonly HeldWorkView[]
  readonly retained?: RetainedObservation
  consumed: boolean
}
type ConsentRecoveryDependencies = {
  executeSyncReset?(input: { readonly record: JsonObject; readonly current: JsonObject }): Promise<ReceivedResetResult>
  executeKeySettings?(expected: JsonObject): Promise<LocalSettingsWriteResult>
  executeFeatureSettings?(expected: JsonObject): Promise<LocalSettingsWriteResult>
  executeSettingsImport?(permit: ExactSettingsImportPermit): Promise<SettingsImportResult>
  readonly filterRecovery?: {
    readonly host: RecoveryHost
    readSync(permit: ExactRetainedFilterPermit): Promise<unknown>
    execute(permit: ExactRetainedFilterPermit): Promise<RetainedFilterExecution>
  }
  onFilterUncertainty?(): void
  readonly playlistRecovery?: {
    readonly host: RecoveryHost
    readSync(permit: ExactRetainedPlaylistPermit): Promise<unknown>
    execute(permit: ExactRetainedPlaylistPermit): Promise<RetainedPlaylistExecution>
  }
  onPlaylistUncertainty?(): void
  observe(): Promise<Readonly<Record<string, unknown>>>
  set(items: JsonObject): Promise<void>
  stopped(): boolean
  revision(): number
  observeRetainedAgreement?(): Promise<InterimPersistenceSnapshot | undefined>
  executeRetainedAgreement?(permit: ExactRetainedAgreementPermit): Promise<RetainedAgreementRecoveryExecution>
  executeRetainedV1Acceptance?(permit: ExactRetainedV1AcceptancePermit): Promise<RetainedV1AcceptanceExecution>
  onRetainedV1Uncertainty(): void
  executeRetainedInstallation?(permit: ExactRetainedInstallationPermit): Promise<RetainedInstallationExecution>
  executeRetainedInstallationAcceptance?(permit: ExactRetainedInstallationAcceptancePermit): Promise<RetainedInstallationAcceptanceExecution>
  onRetainedInstallationUncertainty?(): void
  execute(permit: ExactRemovalPermit): Promise<RemovalResult>
}
export function createConsentRecovery(deps: ConsentRecoveryDependencies) {
  const reviews = new WeakMap<WithdrawnWorkReview, Capture>()
  let v1Closed = false
  let installationClosed = false
  function closeInstallation() {
    installationClosed = true
    deps.onRetainedInstallationUncertainty?.()
  }
  function closeV1() {
    v1Closed = true
    deps.onRetainedV1Uncertainty()
  }
  const filterRecovery = deps.filterRecovery && createWithdrawnFilterRecovery({ ...deps, ...deps.filterRecovery, uncertainty: () => deps.onFilterUncertainty?.() })
  const playlistRecovery = deps.playlistRecovery && createWithdrawnPlaylistRecovery({ ...deps, ...deps.playlistRecovery, uncertainty: () => deps.onPlaylistUncertainty?.() })
  async function read(origin: UiOrigin): Promise<HeldWorkRead> {
    if (!agreementOrigin(origin)) return { kind: "unavailable", reason: "invalid-origin" }
    if (deps.stopped()) return { kind: "unavailable", reason: "disposed" }
    try {
      const records = await deps.observe()
      if (!consentObject(records)) return { kind: "unavailable", reason: "stale" }
      if (
        !Object.hasOwn(records, "consent:state") &&
        !Object.hasOwn(records, settingsImportKey) &&
        !Object.hasOwn(records, featureProgressKey) &&
        !Object.hasOwn(records, keySettingsProgressKey) &&
        !Object.hasOwn(records, receivedResetKey)
      )
        return { kind: "none" }
      const control = readConsentDevice(records)
      const classified = classifyConsentWork(records)
      const selectedFilter = classified.find(view => view.kind === "retained-filter-replacement")
      const filterReady = selectedFilter?.kind === "retained-filter-replacement" && (await filterRecovery?.review(selectedFilter, records))
      const selectedPlaylist = classified.find(view => view.kind === "retained-playlist-restore")
      const playlistReady = selectedPlaylist?.kind === "retained-playlist-restore" && (await playlistRecovery?.review(selectedPlaylist, records))
      let retained: RetainedObservation | undefined
      if (
        classified.some(
          view => view.kind === "retained-agreement" || view.kind === "retained-v1-acceptance" || view.kind === "retained-installation" || view.kind === "retained-installation-acceptance"
        )
      ) {
        try {
          retained = await observeRetained(deps)
        } catch {
          retained = undefined
        }
      }
      if (retained && !sameSyncJson(records, retained.records)) return { kind: "unavailable", reason: "stale" }
      const work = freezeConsentValue(
        classified.map(view => {
          if (view.kind === "retained-filter-replacement" && !filterReady)
            return { kind: "unsupported" as const, operation: "retained" as const, reason: "unsupported-recovery" as const, inspection: view.identity.operation.record }
          if (view.kind === "retained-playlist-restore" && !playlistReady)
            return { kind: "unsupported" as const, operation: "retained" as const, reason: "unsupported-recovery" as const, inspection: view.identity.operation.record }
          if (
            view.kind === "retained-installation-acceptance" &&
            (installationClosed || !retained || !installationAcceptanceSnapshotMatches(view, retained) || !deps.executeRetainedInstallation || !deps.executeRetainedInstallationAcceptance)
          )
            return { kind: "unsupported" as const, operation: "retained" as const, reason: "unsupported-recovery" as const, inspection: view.descriptor.accepted }
          if (view.kind === "retained-installation" && (installationClosed || !retained || !installationSnapshotMatches(view, retained) || !deps.executeRetainedInstallation))
            return { kind: "unsupported" as const, operation: "retained" as const, reason: "unsupported-recovery" as const, inspection: view.identity.operation.record }
          if (view.kind === "retained-v1-acceptance" && (v1Closed || !retained || !v1SnapshotMatches(view, retained.snapshot) || !deps.executeRetainedAgreement || !deps.executeRetainedV1Acceptance))
            return { kind: "unsupported" as const, operation: "retained" as const, reason: "unsupported-recovery" as const, inspection: view.proposal }
          return view.kind === "retained-agreement" && (!retained || !retainedHistoryMatches(view.record, retained.snapshot) || !deps.executeRetainedAgreement)
            ? { kind: "unsupported" as const, operation: "retained" as const, reason: "unsupported-recovery" as const, inspection: view.record }
            : view
        })
      )
      if (deps.stopped()) return { kind: "unavailable", reason: "disposed" }
      const review: WithdrawnWorkReview = Object.freeze({ kind: "withdrawn-work-review" })
      reviews.set(review, { origin: freezeAgreement(origin), records: freezeConsentValue(records), revision: deps.revision(), work, retained, consumed: false })
      return { kind: "held", review, work, consent: control.kind === "supported" ? control.device.consent : null }
    } catch {
      return { kind: "unavailable", reason: "stale" }
    }
  }
  async function recover(origin: UiOrigin, input: { readonly review: WithdrawnWorkReview; readonly job: HeldJobSelection }): Promise<ExactRecoveryResult> {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Reflect.ownKeys(input).length !== 2 ||
      !["review", "job"].every(key => "value" in (Object.getOwnPropertyDescriptor(input, key) ?? {}))
    ) {
      const descriptor = input && typeof input === "object" ? Object.getOwnPropertyDescriptor(input, "review") : undefined
      const attempted = descriptor && "value" in descriptor ? reviews.get(descriptor.value) : undefined
      if (
        attempted?.work.some(
          view =>
            view.kind === "retained-agreement" ||
            view.kind === "retained-v1-acceptance" ||
            view.kind === "retained-installation" ||
            view.kind === "retained-installation-acceptance" ||
            view.kind === "retained-filter-replacement" ||
            view.kind === "retained-playlist-restore"
        )
      )
        attempted.consumed = true
      return { kind: "refused", reason: "invalid-input" }
    }
    const capture = input && reviews.get(input.review)
    if (!capture || capture.consumed) return { kind: "unavailable", reason: "stale" }
    capture.consumed = true
    if (!agreementOrigin(origin)) return { kind: "refused", reason: "invalid-origin" }

    if (deps.stopped()) return { kind: "unavailable", reason: "disposed" }
    const selected = capture.work.find(view => view.kind !== "unsupported" && view.selection === input.job)
    if (selected?.kind === "sync-reset") {
      if (!sameSyncJson(capture.origin, origin)) return { kind: "unavailable", reason: "stale" }
      if (!deps.executeSyncReset) return { kind: "unavailable", reason: "unsupported-recovery" }
      const current = await deps.observe()
      if (!consentObject(current) || !sameSyncJson(current, capture.records) || !sameSyncJson(current[receivedResetKey] ?? null, selected.record)) return { kind: "unavailable", reason: "stale" }
      const result = await deps.executeSyncReset({ record: selected.record, current })
      if (result.kind !== "reset-received") return { kind: "sync-reset-held", result }
      const after = await deps.observe()
      return {
        kind: "recovered",
        job: { kind: "sync-reset", id: result.metadata.id },
        completion: { operation: "sync-reset", result },
        remaining: consentObject(after) ? freezeConsentValue(classifyConsentWork(after)) : []
      }
    }
    if (selected?.kind === "key-settings") {
      if (!deps.executeKeySettings) return { kind: "unavailable", reason: "unsupported-recovery" }
      const records = await deps.observe()
      if (!consentObject(records) || !sameSyncJson(origin, capture.origin) || capture.revision !== deps.revision() || !sameSyncJson(records, capture.records))
        return { kind: "unavailable", reason: "stale" }
      const consent = readConsentDevice(records)
      if (consent.kind !== "supported" || !consent.device.consent || (consent.control && consent.control.state.kind !== "agreed")) return { kind: "refused", reason: "not-agreed" }
      const result = await deps.executeKeySettings(records)
      const after = await deps.observe()
      const marker = consentObject(after) && readKeySettingsProgress(after[keySettingsProgressKey])
      return result.kind === "committed" && consentObject(after) && marker && marker.kind === "valid" && marker.record.state === "terminal" && marker.record.id === selected.id
        ? { kind: "key-settings-recovered", original: selected.original, remaining: freezeConsentValue(classifyConsentWork(after)) }
        : { kind: "key-settings-pending", original: selected.original, result }
    }
    if (selected?.kind === "feature-settings") {
      if (!deps.executeFeatureSettings) return { kind: "unavailable", reason: "unsupported-recovery" }
      const records = await deps.observe()
      if (!consentObject(records) || !sameSyncJson(origin, capture.origin) || capture.revision !== deps.revision() || !sameSyncJson(records, capture.records))
        return { kind: "unavailable", reason: "stale" }
      const consent = readConsentDevice(records)
      if (consent.kind !== "supported" || !consent.device.consent || (consent.control && consent.control.state.kind !== "agreed")) return { kind: "refused", reason: "not-agreed" }
      const result = await deps.executeFeatureSettings(records)
      const after = await deps.observe()
      const marker = consentObject(after) && readFeatureProgress(after[featureProgressKey])
      return result.kind === "committed" && consentObject(after) && marker && marker.kind === "valid" && marker.record.state === "terminal" && marker.record.id === selected.id
        ? { kind: "feature-settings-recovered", original: selected.original, remaining: freezeConsentValue(classifyConsentWork(after)) }
        : { kind: "feature-settings-pending", original: selected.original, result }
    }
    if (selected?.kind === "settings-import") return recoverSettingsImport(deps, origin, capture, selected)
    if (selected?.kind === "retained-filter-replacement") {
      if (origin.incognito) return { kind: "refused", reason: "private" }
      if (!filterRecovery) return { kind: "unavailable", reason: "unsupported-recovery" }
      const result = await filterRecovery.recover(origin, capture, selected)
      if (result.execution.kind === "confirmed" && result.completionCheck.kind === "complete" && result.records)
        return {
          kind: "recovered",
          job: selected.identity,
          completion: { operation: "retained-filter-replacement", result: result.execution },
          remaining: freezeConsentValue(classifyConsentWork(result.records))
        }
      return {
        kind: "authorized-pending",
        job: selected.identity,
        reason: "executor",
        observation: result.execution,
        completionCheck: result.completionCheck.kind === "complete" ? { kind: "different" } : result.completionCheck
      }
    }
    if (selected?.kind === "retained-playlist-restore") {
      if (origin.incognito) return { kind: "refused", reason: "private" }
      if (!playlistRecovery) return { kind: "unavailable", reason: "unsupported-recovery" }
      const result = await playlistRecovery.recover(origin, capture, selected)
      if (result.execution.kind === "confirmed" && result.completionCheck.kind === "complete" && result.records)
        return {
          kind: "recovered",
          job: selected.identity,
          completion: { operation: "retained-playlist-restore", result: result.execution },
          remaining: freezeConsentValue(classifyConsentWork(result.records))
        }
      return {
        kind: "authorized-pending",
        job: selected.identity,
        reason: "executor",
        observation: result.execution,
        completionCheck: result.completionCheck.kind === "complete" ? { kind: "different" } : result.completionCheck
      }
    }
    if (selected?.kind === "retained-installation-acceptance") {
      if (origin.incognito) return { kind: "refused", reason: "private" }
      return installationClosed ? { kind: "unavailable", reason: "stale" } : recoverInstallationAcceptance(deps, origin, capture, selected, closeInstallation)
    }
    if (selected?.kind === "retained-installation") {
      if (origin.incognito) return { kind: "refused", reason: "private" }
      return installationClosed ? { kind: "unavailable", reason: "stale" } : recoverInstallation(deps, origin, capture, selected, closeInstallation)
    }
    if (selected?.kind === "retained-v1-acceptance") return v1Closed ? { kind: "unavailable", reason: "stale" } : recoverRetainedV1(deps, origin, capture, selected, closeV1)
    if (selected?.kind === "retained-agreement") return recoverRetained(deps, origin, capture, selected)
    if (origin.incognito) return { kind: "refused", reason: "private" }
    if (!selected || selected.kind !== "account-removal") return { kind: "unavailable", reason: "unsupported-recovery" }
    let stage: "prepare" | "authorize" = "prepare"
    try {
      const initialRecords = await deps.observe()
      let records: JsonObject
      if (!consentObject(initialRecords)) return { kind: "unavailable", reason: "stale" }
      records = initialRecords
      if (!consentObject(records) || !sameSyncJson(origin, capture.origin) || capture.revision !== deps.revision() || !sameSyncJson(records, capture.records))
        return { kind: "unavailable", reason: "stale" }
      const read = readConsentDevice(records)
      if (read.kind !== "supported" || !read.control) return { kind: "unavailable", reason: "newer-layout" }
      if (read.control.state.kind !== "agreed" || !read.device.consent) return { kind: "refused", reason: "not-agreed" }
      const ledger = jobsFor(records, read.device.id)
      if (!ledger || ledger.next >= Number.MAX_SAFE_INTEGER) return { kind: "unavailable", reason: "stale" }
      const existing = ledger.jobs.find(
        job =>
          job.identity.operation.kind === "account-removal" &&
          job.identity.occurrence === selected.occurrence &&
          job.permission.kind !== "done" &&
          sameSyncJson(job.identity.operation.record, selected.record)
      )
      const identity: RemovalJobIdentity =
        existing?.identity.operation.kind === "account-removal"
          ? { ...existing.identity, operation: existing.identity.operation }
          : { deviceId: read.device.id, occurrence: ledger.next, operation: { kind: "account-removal", record: selected.record }, original: selected.original }
      let entry: ConsentRemovalJob = {
        identity,
        progress: existing?.progress ?? { kind: "accepted" },
        permission: { kind: "prepared", generation: read.control.generation, current: read.device.consent }
      }
      const terminal = existing?.permission.kind === "retiring" && existing.permission.generation === read.control.generation && sameSyncJson(existing.permission.current, read.device.consent)
      if (terminal) entry = { ...existing, identity }
      let currentLedger = existing ? replace(ledger, entry) : { ...ledger, next: ledger.next + 1, jobs: [...ledger.jobs, entry] }
      for (const permission of terminal ? [] : (["prepared", "armed"] as const)) {
        stage = permission === "prepared" ? "prepare" : "authorize"
        entry = { ...entry, permission: { kind: permission, generation: read.control.generation, current: read.device.consent } }
        currentLedger = replace(currentLedger, entry)
        const items = { [consentJobsKey]: currentLedger },
          expected: JsonObject = { ...records, ...items }
        if (deps.stopped()) return { kind: "unavailable", reason: "disposed" }
        let write: AgreementWrite = { kind: "resolved" }
        try {
          await deps.set(items)
        } catch (error) {
          write = { kind: "rejected", error }
        }
        let observed
        try {
          observed = await deps.observe()
        } catch {
          return { kind: "unconfirmed", stage, write, cause: "read-failed" }
        }
        if (deps.stopped()) return { kind: "unconfirmed", stage, write, cause: "stopped" }
        if (!consentObject(observed) || !sameSyncJson(expected, observed)) {
          if (write.kind === "rejected" && consentObject(observed) && sameSyncJson(records, observed)) return { kind: "failed", stage, error: write.error }
          return { kind: "unconfirmed", stage, write, cause: "different" }
        }
        records = observed
      }
      const permit: ExactRemovalPermit = Object.freeze({ [exactRemoval]: true })
      permits.set(permit, { job: entry, generation: read.control.generation, current: read.device.consent, device: read.raw })
      let result: RemovalResult
      try {
        result = await deps.execute(permit)
      } finally {
        permits.delete(permit)
      }
      const after = await deps.observe()
      if (
        result.kind === "committed" &&
        consentObject(after) &&
        !Object.hasOwn(after, pendingAccountRemovalKey) &&
        parseConsentJobs(after[consentJobsKey])?.jobs.some(job => job.identity.occurrence === identity.occurrence && job.permission.kind === "done")
      ) {
        return { kind: "recovered", job: freezeConsentValue(identity), completion: { operation: "account-removal", result }, remaining: freezeConsentValue(classifyConsentWork(after)) }
      }
      return { kind: "authorized-pending", job: freezeConsentValue(identity), reason: "executor", observation: result }
    } catch (error) {
      return { kind: "failed", stage, error }
    }
  }
  return { read, recover }
}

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
  if (!consentObject(second) || !source || !sameValue(second, expected.records)) return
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
async function recoverInstallation(deps: ConsentRecoveryDependencies, origin: UiOrigin, capture: Capture, selected: RetainedInstallationView, uncertainty: () => void): Promise<ExactRecoveryResult> {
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
  if (!consentObject(batch)) throw new Error("Invalid installation acceptance batch")
  return batch
}
async function recoverInstallationAcceptance(
  deps: ConsentRecoveryDependencies,
  origin: UiOrigin,
  capture: Capture,
  selected: RetainedInstallationAcceptanceView,
  uncertainty: () => void
): Promise<ExactRecoveryResult> {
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
