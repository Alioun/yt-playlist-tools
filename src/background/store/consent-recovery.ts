import { keySettingsProgressKey, readKeySettingsProgress } from "./key-settings-progress"
import { featureProgressKey, readFeatureProgress } from "./feature-settings-progress"
import type { LocalSettingsWriteResult } from "./settings-transaction"
import type { Origin } from "../../shared/contracts/results"
import type { JsonObject } from "../../shared/contracts/json"
import { freezeAgreement, agreementOrigin, type AgreementWrite } from "./consent-agreement"
import { readConsentDevice, freezeConsentValue, type Agreement } from "./consent-withdrawal"
import type { RemovalResult } from "./account-removal-execution"
import { sameSyncJson } from "./sync-write-admission"
import { receivedResetKey, type ReceivedResetResult } from "./sync-reset-receive"
import type { InterimPersistenceSnapshot } from "./interim-persistence"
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
import type { RetainedFilterJobIdentity, RetainedPlaylistJobIdentity } from "./withdrawn-document-record"
import { jobsFor, consentJobsKey, parseConsentJobs, type RemovalJobIdentity, type ConsentJobs, type ConsentRemovalJob, type Permission } from "./consent-jobs"
import { classifyConsentWork, installationAcceptanceSnapshotMatches, installationSnapshotMatches, type HeldWorkView, type RetainedObservation, type HeldJobSelection } from "./consent-work"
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
  type RetainedAgreementRecoveryOutcome
} from "./retained-agreement-recovery"
import {
  recoverInstallation,
  recoverInstallationAcceptance,
  type ExactRetainedInstallationPermit,
  type RetainedInstallationExecution,
  type ExactRetainedInstallationAcceptancePermit,
  type RetainedInstallationAcceptanceExecution,
  type RetainedInstallationRecoveryOutcome
} from "./retained-installation-recovery"
import { isJsonObject } from "../../shared/contracts/json"

type UiOrigin = Extract<Origin, { kind: "ui" }>
export type WithdrawnWorkReview = { readonly kind: "withdrawn-work-review" }
export type HeldWorkRead =
  | { readonly kind: "none" }
  | { readonly kind: "held"; readonly review: WithdrawnWorkReview; readonly work: readonly HeldWorkView[]; readonly consent: Agreement | null }
  | { readonly kind: "unavailable"; readonly reason: "disposed" | "startup" | "stale" | "newer-layout" | "invalid-origin" }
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
  | RetainedInstallationRecoveryOutcome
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
      if (!isJsonObject(records)) return { kind: "unavailable", reason: "stale" }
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
      if (!isJsonObject(current) || !sameSyncJson(current, capture.records) || !sameSyncJson(current[receivedResetKey] ?? null, selected.record)) return { kind: "unavailable", reason: "stale" }
      const result = await deps.executeSyncReset({ record: selected.record, current })
      if (result.kind !== "reset-received") return { kind: "sync-reset-held", result }
      const after = await deps.observe()
      return {
        kind: "recovered",
        job: { kind: "sync-reset", id: result.metadata.id },
        completion: { operation: "sync-reset", result },
        remaining: isJsonObject(after) ? freezeConsentValue(classifyConsentWork(after)) : []
      }
    }
    if (selected?.kind === "key-settings") {
      if (!deps.executeKeySettings) return { kind: "unavailable", reason: "unsupported-recovery" }
      const records = await deps.observe()
      if (!isJsonObject(records) || !sameSyncJson(origin, capture.origin) || capture.revision !== deps.revision() || !sameSyncJson(records, capture.records))
        return { kind: "unavailable", reason: "stale" }
      const consent = readConsentDevice(records)
      if (consent.kind !== "supported" || !consent.device.consent || (consent.control && consent.control.state.kind !== "agreed")) return { kind: "refused", reason: "not-agreed" }
      const result = await deps.executeKeySettings(records)
      const after = await deps.observe()
      const marker = isJsonObject(after) && readKeySettingsProgress(after[keySettingsProgressKey])
      return result.kind === "committed" && isJsonObject(after) && marker && marker.kind === "valid" && marker.record.state === "terminal" && marker.record.id === selected.id
        ? { kind: "key-settings-recovered", original: selected.original, remaining: freezeConsentValue(classifyConsentWork(after)) }
        : { kind: "key-settings-pending", original: selected.original, result }
    }
    if (selected?.kind === "feature-settings") {
      if (!deps.executeFeatureSettings) return { kind: "unavailable", reason: "unsupported-recovery" }
      const records = await deps.observe()
      if (!isJsonObject(records) || !sameSyncJson(origin, capture.origin) || capture.revision !== deps.revision() || !sameSyncJson(records, capture.records))
        return { kind: "unavailable", reason: "stale" }
      const consent = readConsentDevice(records)
      if (consent.kind !== "supported" || !consent.device.consent || (consent.control && consent.control.state.kind !== "agreed")) return { kind: "refused", reason: "not-agreed" }
      const result = await deps.executeFeatureSettings(records)
      const after = await deps.observe()
      const marker = isJsonObject(after) && readFeatureProgress(after[featureProgressKey])
      return result.kind === "committed" && isJsonObject(after) && marker && marker.kind === "valid" && marker.record.state === "terminal" && marker.record.id === selected.id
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
      if (!isJsonObject(initialRecords)) return { kind: "unavailable", reason: "stale" }
      records = initialRecords
      if (!isJsonObject(records) || !sameSyncJson(origin, capture.origin) || capture.revision !== deps.revision() || !sameSyncJson(records, capture.records))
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
        if (!isJsonObject(observed) || !sameSyncJson(expected, observed)) {
          if (write.kind === "rejected" && isJsonObject(observed) && sameSyncJson(records, observed)) return { kind: "failed", stage, error: write.error }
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
        isJsonObject(after) &&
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
