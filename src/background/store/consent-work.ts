import { isJsonValue, type JsonObject, type JsonValue } from "../../shared/contracts/json"
import { detachAgreement } from "./consent-agreement"
import { consentObject, sameConsentValue as sameValue, readConsentDevice, freezeConsentValue, type Agreement } from "./consent-withdrawal"
import { keySettingsProgressKey, keySettingsWork, readKeySettingsProgress, type KeySettingsWorkView } from "./key-settings-progress"
import { featureProgressKey, featureProgressWork, readFeatureProgress, type FeatureProgressView } from "./feature-settings-progress"
import type { Snapshot } from "../../shared/model/settings-view"
import { sameSyncJson } from "./sync-write-admission"
import { readSyncJoinCheckpoint, pendingSyncJoinKey } from "./sync-join-persistence"
import { receivedResetKey, receivedResetResumable, readReceivedReset } from "./sync-reset-receive"
import { interimConversionKey, readRetainedInterim, retainedAgreementDevice, isInterimSourceKey, isInterimCanonicalKey, type InterimPersistenceSnapshot } from "./interim-persistence"
import {
  deriveInterimInstallationEffect,
  readInterimInstallationHistory,
  recoveredRetainedInstallationDifference,
  type ConfirmedRetainedAgreementV2,
  type AcceptedRetainedInstallationV3,
  type InstalledRetainedInstallationV3
} from "./interim-installation"
import { parsePendingAccountRemoval, pendingAccountRemovalKey } from "./account-removal-record"
import { readRetainedCheckpoint, readRetainedRecovery } from "./interim-checkpoint"
import {
  jobsFor,
  isV1,
  v1ReceiptIdentity,
  isAcceptedV2,
  retainedLedgerFor,
  isAcceptedInstallation,
  installationIdentity,
  type RetainedInstallationJobIdentity,
  type RetainedInstallationDescriptor,
  type ConsentRetainedInstallationProposal,
  type RetainedV1Descriptor,
  type ConsentRetainedV1Proposal,
  type ConsentJobs,
  type ConsentSettingsImportJob
} from "./consent-jobs"
import { documentKey, parseDocumentKey } from "../../shared/model"
import { startingCanonical, recoveryRetained, recoveryHistory } from "./interim-recovery-record"
import {
  isAcceptedFilterRecord,
  isAcceptedPlaylistRecord,
  completedFilterRecord,
  completedPlaylistRecord,
  acceptingPlaylistAgreement,
  type RetainedFilterJobIdentity,
  type CompletedFilterRecord,
  type RetainedPlaylistJobIdentity,
  type CompletedPlaylistRecord,
  type AcceptedFilterRecord,
  type AcceptedPlaylistRecord
} from "./withdrawn-document-record"
import { importJson, readSettingsImport, settingsImportKey } from "./settings-import-persistence"

function json(raw: unknown): JsonObject {
  if (!consentObject(raw)) throw new TypeError("Expected complete JSON object")
  return detachAgreement(raw)
}

export type HeldJobSelection = { readonly kind: "held-job-selection" }

export type HeldWorkView =
  | { readonly kind: "sync-reset"; readonly selection: HeldJobSelection; readonly record: JsonObject; readonly resume: "current-agreement" | "explicit-recovery" }
  | KeySettingsWorkView
  | FeatureProgressView
  | SettingsImportView
  | RetainedPlaylistView
  | RetainedFilterView
  | RetainedV1AcceptanceView
  | RetainedInstallationView
  | RetainedInstallationAcceptanceView
  | {
      readonly kind: "account-removal"
      readonly selection: HeldJobSelection
      readonly occurrence: number
      readonly record: JsonObject
      readonly original: Agreement
      readonly recoverability: "exact-removal"
    }
  | {
      readonly kind: "retained-agreement"
      readonly selection: HeldJobSelection
      readonly occurrence: number
      readonly record: JsonObject
      readonly original: Agreement
      readonly current: Agreement
      readonly stages: readonly RetainedAgreementRecoveryStage[]
      readonly recoverability: "exact-retained-agreement"
    }
  | {
      readonly kind: "unsupported"
      readonly operation: "legacy" | "retained" | "join" | "control" | "removal"
      readonly reason: "unsupported-recovery" | "invalid" | "newer-version"
      readonly inspection?: JsonValue
    }

export type RetainedAgreementRecoveryStage = "retire" | "record" | "done"

export type RetainedInstallationRecoveryStage = "documents" | "retire" | "record" | "done"
export type RetainedInstallationView = {
  readonly kind: "retained-installation"
  readonly selection: HeldJobSelection
  readonly identity: RetainedInstallationJobIdentity
  readonly registration: "unregistered" | "registered"
  readonly checkpoint: "accepted" | "installed"
  readonly progress: "accepted" | "terminal"
  readonly current: Agreement
  readonly stages: readonly RetainedInstallationRecoveryStage[]
  readonly recoverability: "exact-retained-installation"
}

export type RetainedInstallationAcceptanceView = {
  readonly kind: "retained-installation-acceptance"
  readonly selection: HeldJobSelection
  readonly descriptor: RetainedInstallationDescriptor
  readonly registration: ConsentRetainedInstallationProposal["registration"]
  readonly checkpoint: "agreed" | "accepted" | "installed"
  readonly current: Agreement
  readonly stages: readonly ("prepare" | "authorize" | "accept" | RetainedInstallationRecoveryStage)[]
  readonly recoverability: "exact-retained-installation-acceptance"
}

export type RetainedV1AcceptanceView = {
  readonly kind: "retained-v1-acceptance"
  readonly selection: HeldJobSelection
  readonly proposal: RetainedV1Descriptor
  readonly registration: ConsentRetainedV1Proposal["registration"]
  readonly current: Agreement
  readonly checkpoint: "v1" | "accepted" | "confirmed"
  readonly stages: readonly ("prepare" | "authorize" | "accept" | RetainedAgreementRecoveryStage)[]
  readonly recoverability: "exact-retained-v1-acceptance"
}

export function classifyConsentWork(records: JsonObject): readonly HeldWorkView[] {
  const work: HeldWorkView[] = [...keySettingsWork(records), ...featureProgressWork(records)],
    read = readConsentDevice(records)
  if (Object.hasOwn(records, receivedResetKey)) {
    const marker = readReceivedReset(records[receivedResetKey]),
      raw = records[receivedResetKey]
    if (marker && consentObject(raw))
      work.push({
        kind: "sync-reset",
        selection: Object.freeze({ kind: "held-job-selection" }),
        record: freezeConsentValue(raw),
        resume: receivedResetResumable(records) ? "current-agreement" : "explicit-recovery"
      })
    else work.push({ kind: "unsupported", operation: "control", reason: "invalid", inspection: { key: receivedResetKey } })
  }
  const keys = readKeySettingsProgress(records[keySettingsProgressKey])
  if (keys.kind === "invalid" || keys.kind === "newer-version") work.push({ kind: "unsupported", operation: "control", reason: keys.kind, inspection: { key: keySettingsProgressKey } })
  const feature = readFeatureProgress(records[featureProgressKey])
  if (feature.kind === "invalid" || feature.kind === "newer-version")
    work.push({ kind: "unsupported", operation: "control", reason: feature.kind === "invalid" ? "invalid" : "newer-version", inspection: { key: featureProgressKey } })
  if (read.kind === "supported" && !read.control && (feature.kind === "valid" || keys.kind === "valid")) return [...work, ...settingsImportWork(records, undefined)]
  if (read.kind !== "supported" || !read.control) return [...work, { kind: "unsupported", operation: "control", reason: "invalid" }, ...settingsImportWork(records, undefined)]
  if (read.control.state.kind === "withdrawing")
    work.push({ kind: "unsupported", operation: "control", reason: "unsupported-recovery", inspection: { state: "withdrawing", prior: read.control.state.prior } })
  const ledger = jobsFor(records, read.device.id)
  if (!ledger) work.push({ kind: "unsupported", operation: "control", reason: "invalid" })
  if (Object.hasOwn(records, pendingAccountRemovalKey)) {
    const parsed = parsePendingAccountRemoval(records[pendingAccountRemovalKey])
    if (parsed && parsed.record.deviceId === read.device.id && ledger && ledger.next < Number.MAX_SAFE_INTEGER) {
      const active = [...ledger.jobs]
        .reverse()
        .find(job => job.identity.operation.kind === "account-removal" && job.permission.kind !== "done" && sameSyncJson(job.identity.operation.record, parsed.raw))
      work.push({
        kind: "account-removal",
        selection: Object.freeze({ kind: "held-job-selection" }),
        occurrence: active?.identity.occurrence ?? ledger.next,
        record: parsed.raw,
        original: parsed.record.consent,
        recoverability: "exact-removal"
      })
    } else work.push({ kind: "unsupported", operation: "removal", reason: "invalid" })
  }
  if (!Object.hasOwn(records, pendingAccountRemovalKey) && ledger)
    for (const job of ledger.jobs) {
      if (job.identity.operation.kind !== "account-removal") continue
      if (job.progress.kind === "terminal" && job.permission.kind !== "done")
        work.push({
          kind: "account-removal",
          selection: Object.freeze({ kind: "held-job-selection" }),
          occurrence: job.identity.occurrence,
          record: job.identity.operation.record,
          original: job.identity.original,
          recoverability: "exact-removal"
        })
      else if (job.permission.kind !== "done")
        work.push({ kind: "unsupported", operation: "removal", reason: "invalid", inspection: { occurrence: job.identity.occurrence, reason: "marker-missing" } })
    }
  if (Object.hasOwn(records, pendingAccountRemovalKey) && ledger)
    for (const job of ledger.jobs) {
      if (job.identity.operation.kind === "account-removal" && job.permission.kind !== "done" && !sameSyncJson(job.identity.operation.record, records[pendingAccountRemovalKey] ?? null))
        work.push({ kind: "unsupported", operation: "removal", reason: "invalid", inspection: { occurrence: job.identity.occurrence, reason: "marker-different" } })
    }
  work.push(...settingsImportWork(records, ledger))
  const checkpoint = readRetainedCheckpoint(records[interimConversionKey])
  const released = checkpoint.kind === "authority" && checkpoint.checkpoint.handoff.kind === "canonical" && checkpoint.checkpoint.pending.kind === "none"
  const v1 = retainedV1Selection(records, ledger)
  if (v1) work.push(v1)
  const retained = !v1Proposal(ledger) && checkpoint.kind === "agreement" ? retainedSelection(records, ledger) : undefined
  if (retained) work.push(retained)
  const installationAcceptance = installationAcceptanceSelection(records, ledger)
  if (installationAcceptance) work.push(installationAcceptance)
  const installation = !ledger?.retainedInstallation && installationSelection(records, ledger)
  if (installation) work.push(installation)
  const filter = withdrawnFilterSelection(records, ledger)
  if (filter) work.push(filter)
  const playlist = withdrawnPlaylistSelection(records, ledger)
  if (playlist) work.push(playlist)
  if (ledger)
    for (const job of ledger.jobs) {
      if (
        job.identity.operation.kind === "retained-agreement" &&
        job.permission.kind !== "done" &&
        (!retained || retained.occurrence !== job.identity.occurrence) &&
        !(v1?.registration.kind === "registered" && v1.registration.occurrence === job.identity.occurrence)
      )
        work.push({ kind: "unsupported", operation: "retained", reason: "invalid", inspection: { occurrence: job.identity.occurrence, reason: "checkpoint-different" } })
    }
  if (Object.hasOwn(records, interimConversionKey) && !released && !retained && !v1 && !installation && !installationAcceptance && !filter && !playlist)
    work.push({
      kind: "unsupported",
      operation: "retained",
      reason: checkpoint.kind === "newer-version" ? "newer-version" : "unsupported-recovery",
      inspection: { key: interimConversionKey, raw: records[interimConversionKey] ?? null }
    })
  if ((!released && Object.keys(records).some(isInterimSourceKey)) || read.device.upgradeNote?.state === "pending")
    work.push({ kind: "unsupported", operation: "legacy", reason: "unsupported-recovery", inspection: { names: Object.keys(records).filter(isInterimSourceKey), note: read.raw.upgradeNote ?? null } })
  const join = readSyncJoinCheckpoint(records[pendingSyncJoinKey])
  if (join.kind !== "absent" && !(join.kind === "valid" && join.checkpoint.phase === "off"))
    work.push({
      kind: "unsupported",
      operation: "join",
      reason: join.kind === "newer-version" ? "newer-version" : "unsupported-recovery",
      inspection: { key: pendingSyncJoinKey, raw: records[pendingSyncJoinKey] ?? null }
    })
  return work
}

export type RetainedObservation = { readonly records: JsonObject; readonly snapshot: InterimPersistenceSnapshot; readonly revision: number }

export function v1Proposal(ledger: ConsentJobs | undefined): ConsentRetainedV1Proposal | undefined {
  return ledger && "retainedV1" in ledger ? ledger.retainedV1 : undefined
}

export function retainedV1Selection(records: JsonObject, ledger: ConsentJobs | undefined): RetainedV1AcceptanceView | undefined {
  const read = readConsentDevice(records),
    raw = records[interimConversionKey],
    checkpoint = readRetainedCheckpoint(raw)
  if (
    read.kind !== "supported" ||
    !read.control ||
    read.control.state.kind !== "agreed" ||
    read.control.generation >= Number.MAX_SAFE_INTEGER ||
    read.control.lastAgreementAt >= Number.MAX_SAFE_INTEGER ||
    !ledger ||
    ledger.next >= Number.MAX_SAFE_INTEGER
  )
    return
  const saved = v1Proposal(ledger)
  let proposal: RetainedV1Descriptor, registration: ConsentRetainedV1Proposal["registration"], stage: RetainedV1AcceptanceView["checkpoint"]
  if (checkpoint.kind === "valid" && isV1(raw)) {
    if (saved && !sameValue(saved.descriptor.retained, raw)) return
    if (saved?.registration.kind === "registered") {
      const job = ledger.jobs.find(job => sameValue(job.identity, v1ReceiptIdentity(saved.descriptor, saved.registration.kind === "registered" ? saved.registration.occurrence : -1)))
      if (!job || job.progress.kind !== "accepted" || job.permission.kind === "done") return
      proposal = saved.descriptor
      registration = saved.registration
    } else {
      if (ledger.jobs.some(job => job.identity.operation.kind === "retained-agreement" && sameValue(job.identity.operation.record.retained, raw))) return
      const device = retainedAgreementDevice(checkpoint.checkpoint, read.control.state.current)
      if (!device) return
      const accepted = { v: 2, kind: "retained-interim", retained: raw, agreement: { kind: "accepted", effect: { consent: read.control.state.current, device } } }
      if (!isAcceptedV2(accepted)) return
      proposal = { kind: "retained-v1-acceptance", deviceId: read.device.id, retained: raw, accepted, proposedUnder: { generation: read.control.generation, current: read.control.state.current } }
      registration = { kind: "unregistered", expectedNext: ledger.next }
    }
    stage = "v1"
  } else if (checkpoint.kind === "agreement" && saved) {
    proposal = saved.descriptor
    registration = saved.registration
    stage = checkpoint.checkpoint.agreement.kind
    if (!sameValue(raw, stage === "accepted" ? proposal.accepted : confirmedRecord(proposal.accepted))) return
    if (registration.kind === "unregistered") {
      if (stage !== "accepted" || registration.expectedNext !== ledger.next || ledger.jobs.some(job => sameValue(job.identity.operation.record, proposal.accepted))) return
    } else {
      const job = ledger.jobs.find(job => sameValue(job.identity, v1ReceiptIdentity(proposal, saved.registration.kind === "registered" ? saved.registration.occurrence : -1)))
      if (!job || job.permission.kind === "done" || (stage === "confirmed" && job.progress.kind !== "terminal")) return
    }
  } else return
  const original = readRetainedInterim(proposal.retained)
  if (original.kind !== "valid") return
  const projected = retainedAgreementDevice(original.checkpoint, read.control.state.current)
  if (
    !projected ||
    !Object.hasOwn(proposal.retained.canonical, "device") ||
    !sameValue(projected, read.raw) ||
    !sameValue(proposal.retained.source, Object.fromEntries(Object.entries(records).filter(([key]) => isInterimSourceKey(key)))) ||
    !sameValue({ ...proposal.retained.canonical, device: projected }, Object.fromEntries(Object.entries(records).filter(([key]) => isInterimCanonicalKey(key))))
  )
    return
  return {
    kind: "retained-v1-acceptance",
    selection: Object.freeze({ kind: "held-job-selection" }),
    proposal,
    registration,
    current: read.control.state.current,
    checkpoint: stage,
    stages: ["prepare", "authorize", ...(stage === "v1" || registration.kind === "unregistered" ? ["accept" as const] : []), "retire", ...(stage === "confirmed" ? [] : ["record" as const]), "done"],
    recoverability: "exact-retained-v1-acceptance"
  }
}
export function retainedSelection(records: JsonObject, ledger: ConsentJobs | undefined): Extract<HeldWorkView, { kind: "retained-agreement" }> | undefined {
  const read = readConsentDevice(records),
    checkpoint = readRetainedCheckpoint(records[interimConversionKey])
  if (
    read.kind !== "supported" ||
    !read.control ||
    read.control.state.kind !== "agreed" ||
    read.control.generation >= Number.MAX_SAFE_INTEGER ||
    read.control.lastAgreementAt >= Number.MAX_SAFE_INTEGER ||
    !ledger ||
    ledger.next >= Number.MAX_SAFE_INTEGER ||
    checkpoint.kind !== "agreement"
  )
    return
  const active = [...ledger.jobs]
    .reverse()
    .find(
      job =>
        job.identity.operation.kind === "retained-agreement" &&
        job.permission.kind !== "done" &&
        (sameSyncJson(job.identity.operation.record, records[interimConversionKey] ?? null) ||
          (job.progress.kind === "terminal" && sameValue(confirmedRecord(job.identity.operation.record), records[interimConversionKey])))
    )
  if (checkpoint.checkpoint.agreement.kind === "confirmed" && !active) return
  if (
    !active &&
    (ledger.next >= Number.MAX_SAFE_INTEGER || ledger.jobs.some(job => job.identity.operation.kind === "retained-agreement" && sameValue(job.identity.operation.record, records[interimConversionKey])))
  )
    return
  const record = active?.identity.operation.record ?? records[interimConversionKey]
  if (!consentObject(record)) return
  const accepted = readRetainedCheckpoint(record)
  if (
    accepted.kind !== "agreement" ||
    accepted.checkpoint.agreement.kind !== "accepted" ||
    !sameValue(Object.getOwnPropertyDescriptor(accepted.checkpoint.agreement.effect.device, "id")?.value, read.device.id)
  )
    return
  const original = accepted.checkpoint.retained
  const effectDevice: unknown = accepted.checkpoint.agreement.effect.device,
    canonical: unknown = original.canonical
  if (!consentObject(effectDevice) || !consentObject(canonical)) return
  if (
    !sameValue(read.raw, { ...effectDevice, consent: read.control.state.current }) ||
    !sameValue(original.source, Object.fromEntries(Object.entries(records).filter(([key]) => isInterimSourceKey(key)))) ||
    !sameValue({ ...canonical, device: read.raw }, Object.fromEntries(Object.entries(records).filter(([key]) => isInterimCanonicalKey(key))))
  )
    return
  return {
    kind: "retained-agreement",
    selection: Object.freeze({ kind: "held-job-selection" }),
    occurrence: active?.identity.occurrence ?? ledger.next,
    record,
    original: accepted.checkpoint.agreement.effect.consent,
    current: { ...read.control.state.current },
    stages: checkpoint.checkpoint.agreement.kind === "confirmed" ? ["retire", "done"] : ["retire", "record", "done"],
    recoverability: "exact-retained-agreement"
  }
}
function isConfirmedRecord(raw: JsonObject): raw is JsonObject & ConfirmedRetainedAgreementV2 {
  const parsed = readRetainedCheckpoint(raw)
  return parsed.kind === "agreement" && parsed.checkpoint.agreement.kind === "confirmed"
}
export function confirmedRecord(record: JsonObject): (ConfirmedRetainedAgreementV2 & JsonObject) | undefined {
  const parsed = readRetainedCheckpoint(record),
    agreement = record.agreement
  if (parsed.kind !== "agreement" || parsed.checkpoint.agreement.kind !== "accepted" || !consentObject(agreement)) return
  const confirmed = { ...record, agreement: { ...agreement, kind: "confirmed" } }
  return isConfirmedRecord(confirmed) ? confirmed : undefined
}

export function installedInstallation(record: AcceptedRetainedInstallationV3 & JsonObject): InstalledRetainedInstallationV3 & JsonObject {
  const raw: JsonObject = record
  const installed = { ...raw, installation: { ...record.installation, kind: "installed" } }
  function valid(value: unknown): value is InstalledRetainedInstallationV3 & JsonObject {
    if (!consentObject(value)) return false
    const read = readRetainedCheckpoint(value)
    return read.kind === "installation" && read.checkpoint.installation.kind === "installed"
  }
  if (!valid(installed)) throw new Error("Invalid installed receipt")
  return installed
}
export function installationSnapshotMatches(view: RetainedInstallationView, observed: Pick<RetainedObservation, "records" | "snapshot">): boolean {
  const history = readInterimInstallationHistory(observed.records)
  if (history.kind !== "history" || (view.checkpoint === "installed" && view.progress !== "terminal")) return false
  const expected = view.checkpoint === "installed" ? ({ checkpoint: "installed", progress: "terminal" } as const) : ({ checkpoint: "accepted", progress: view.progress } as const)
  const accepted = view.identity.operation.record as unknown as Snapshot<AcceptedRetainedInstallationV3>
  return (
    recoveredRetainedInstallationDifference({ accepted, effect: view.identity.operation.effect, current: observed.snapshot, history: history.history, agreement: view.current, expected }) === undefined
  )
}
export function installationSelection(records: JsonObject, ledger: ConsentJobs | undefined): RetainedInstallationView | undefined {
  const read = readConsentDevice(records),
    raw = records[interimConversionKey],
    parsed = readRetainedCheckpoint(raw)
  if (
    read.kind !== "supported" ||
    !read.control ||
    read.control.state.kind !== "agreed" ||
    read.control.generation >= Number.MAX_SAFE_INTEGER ||
    read.control.lastAgreementAt >= Number.MAX_SAFE_INTEGER ||
    !ledger ||
    ledger.retainedInstallation ||
    ledger.next >= Number.MAX_SAFE_INTEGER ||
    parsed.kind !== "installation"
  )
    return
  if (Object.hasOwn(records, pendingAccountRemovalKey) || ledger.jobs.some(job => job.identity.operation.kind !== "retained-installation" && job.permission.kind !== "done")) return
  const join = readSyncJoinCheckpoint(records[pendingSyncJoinKey])
  if (join.kind !== "absent" && !(join.kind === "valid" && join.checkpoint.phase === "off")) return
  const matches = ledger.jobs.filter(
    job => job.identity.operation.kind === "retained-installation" && (sameValue(job.identity.operation.record, raw) || sameValue(installedInstallation(job.identity.operation.record), raw))
  )
  if (
    matches.length > 1 ||
    matches.some(job => job.permission.kind === "done") ||
    ledger.jobs.some(job => job.identity.operation.kind === "retained-installation" && job.permission.kind !== "done" && !matches.includes(job))
  )
    return
  const existing = matches[0]
  let identity: RetainedInstallationJobIdentity, progress: "accepted" | "terminal"
  if (existing?.identity.operation.kind === "retained-installation") {
    identity = { ...existing.identity, operation: existing.identity.operation }
    progress = existing.progress.kind
  } else {
    if (!isAcceptedInstallation(raw)) return
    const derived = deriveInterimInstallationEffect(parsed.checkpoint.agreed)
    if (derived.kind !== "effect" || !consentObject(derived.effect)) return
    identity = { deviceId: read.device.id, occurrence: ledger.next, operation: { kind: "retained-installation", record: raw, effect: derived.effect }, original: raw.agreed.agreement.effect.consent }
    progress = "accepted"
  }
  if (
    identity.deviceId !== read.device.id ||
    !sameValue(identity.operation.record.agreed.agreement.effect.device.id, read.device.id) ||
    (parsed.checkpoint.installation.kind === "installed" && progress !== "terminal")
  )
    return
  const view: RetainedInstallationView = {
    kind: "retained-installation",
    selection: Object.freeze({ kind: "held-job-selection" }),
    identity,
    registration: existing ? "registered" : "unregistered",
    checkpoint: parsed.checkpoint.installation.kind,
    progress,
    current: read.control.state.current,
    stages: [...(progress === "accepted" ? ["documents" as const] : []), "retire", ...(parsed.checkpoint.installation.kind === "accepted" ? ["record" as const] : []), "done"],
    recoverability: "exact-retained-installation"
  }
  const snapshot: InterimPersistenceSnapshot = {
    source: Object.fromEntries(Object.entries(records).filter(([key]) => isInterimSourceKey(key))),
    canonical: Object.fromEntries(Object.entries(records).filter(([key]) => isInterimCanonicalKey(key))),
    checkpoint: { kind: "present", value: raw! },
    historicalAuthorization: identity.operation.record.agreed.retained.historicalAuthorization,
    priorCredentialPresence: identity.operation.record.agreed.retained.priorCredentialPresence
  }
  return installationSnapshotMatches(view, { records, snapshot }) ? view : undefined
}

export function installationAcceptanceSnapshotMatches(view: RetainedInstallationAcceptanceView, observed: Pick<RetainedObservation, "records" | "snapshot">): boolean {
  const history = readInterimInstallationHistory(observed.records)
  if (history.kind !== "history") return false
  const accepted = view.descriptor.accepted as unknown as Snapshot<AcceptedRetainedInstallationV3>
  const ledger = retainedLedgerFor(observed.records, view.descriptor.deviceId)
  const job =
    view.registration.kind === "registered"
      ? ledger?.jobs.find(job => sameValue(job.identity, installationIdentity(view.descriptor, view.registration.kind === "registered" ? view.registration.occurrence : -1)))
      : undefined
  const expected =
    view.checkpoint === "agreed"
      ? ({ checkpoint: "agreed", progress: "draft" } as const)
      : view.checkpoint === "installed"
        ? ({ checkpoint: "installed", progress: "terminal" } as const)
        : ({ checkpoint: "accepted", progress: view.registration.kind === "unregistered" ? "draft" : (job?.progress.kind ?? "accepted") } as const)
  if ((view.checkpoint === "agreed" && job && job.progress.kind !== "accepted") || (view.checkpoint === "installed" && job?.progress.kind !== "terminal")) return false
  return recoveredRetainedInstallationDifference({ accepted, effect: view.descriptor.effect, current: observed.snapshot, history: history.history, agreement: view.current, expected }) === undefined
}
export function installationAcceptanceSelection(records: JsonObject, ledger: ConsentJobs | undefined): RetainedInstallationAcceptanceView | undefined {
  const read = readConsentDevice(records),
    raw = records[interimConversionKey],
    parsed = readRetainedCheckpoint(raw)
  if (
    read.kind !== "supported" ||
    !read.control ||
    read.control.state.kind !== "agreed" ||
    read.control.generation >= Number.MAX_SAFE_INTEGER ||
    read.control.lastAgreementAt >= Number.MAX_SAFE_INTEGER ||
    !ledger ||
    ledger.next >= Number.MAX_SAFE_INTEGER
  )
    return
  if (Object.hasOwn(records, pendingAccountRemovalKey) || ledger.jobs.some(job => job.identity.operation.kind !== "retained-installation" && job.permission.kind !== "done")) return
  const join = readSyncJoinCheckpoint(records[pendingSyncJoinKey])
  if (join.kind !== "absent" && !(join.kind === "valid" && join.checkpoint.phase === "off")) return
  const saved = ledger.retainedInstallation
  let descriptor: RetainedInstallationDescriptor, registration: ConsentRetainedInstallationProposal["registration"], checkpoint: RetainedInstallationAcceptanceView["checkpoint"]
  if (isConfirmedRecordValue(raw)) {
    if (ledger.jobs.some(job => job.identity.operation.kind === "retained-installation" && sameValue(job.identity.operation.record.agreed, raw) && job.permission.kind === "done")) return
    if (saved?.registration.kind === "registered") {
      if (!sameValue(saved.descriptor.accepted.agreed, raw)) return
      descriptor = saved.descriptor
      registration = saved.registration
    } else {
      const history = readInterimInstallationHistory(records)
      const accepted: unknown = history.kind === "history" ? { v: 3, kind: "retained-interim", agreed: raw, installation: { kind: "accepted", history: history.history } } : undefined
      if (!isAcceptedInstallation(accepted)) return
      const candidate = readRetainedCheckpoint(accepted)
      if (candidate.kind !== "installation") return
      const derived = deriveInterimInstallationEffect(candidate.checkpoint.agreed)
      if (derived.kind !== "effect" || !consentObject(derived.effect)) return
      descriptor = { kind: "retained-installation", deviceId: read.device.id, accepted, effect: derived.effect }
      registration = { kind: "unregistered", expectedNext: ledger.next }
      if (saved && sameValue(saved.descriptor.accepted.agreed, raw) && !sameValue(saved.descriptor, descriptor)) return
    }
    checkpoint = "agreed"
  } else if (parsed.kind === "installation" && saved) {
    descriptor = saved.descriptor
    registration = saved.registration
    checkpoint = parsed.checkpoint.installation.kind
    if (!sameValue(raw, checkpoint === "accepted" ? descriptor.accepted : installedInstallation(descriptor.accepted))) return
    if (registration.kind === "unregistered" && (checkpoint !== "accepted" || registration.expectedNext !== ledger.next)) return
  } else return
  if (descriptor.deviceId !== read.device.id || !sameValue(descriptor.accepted.agreed.agreement.effect.device.id, read.device.id)) return
  const matches = ledger.jobs.filter(job => job.identity.operation.kind === "retained-installation" && sameValue(job.identity.operation.record, descriptor.accepted))
  if (registration.kind === "unregistered" ? matches.length !== 0 : matches.length !== 1 || !sameValue(matches[0]?.identity, installationIdentity(descriptor, registration.occurrence))) return
  const job = matches[0]
  if (job?.permission.kind === "done" || ledger.jobs.some(job => job.identity.operation.kind === "retained-installation" && job.permission.kind !== "done" && !matches.includes(job))) return
  if ((checkpoint === "agreed" && job?.progress.kind === "terminal") || (checkpoint === "installed" && job?.progress.kind !== "terminal")) return
  const view: RetainedInstallationAcceptanceView = {
    kind: "retained-installation-acceptance",
    selection: Object.freeze({ kind: "held-job-selection" }),
    descriptor,
    registration,
    checkpoint,
    current: read.control.state.current,
    stages: [
      "prepare",
      "authorize",
      ...(checkpoint === "agreed" || registration.kind === "unregistered" ? ["accept" as const] : []),
      ...(job?.progress.kind !== "terminal" ? ["documents" as const] : []),
      "retire",
      ...(checkpoint !== "installed" ? ["record" as const] : []),
      "done"
    ],
    recoverability: "exact-retained-installation-acceptance"
  }
  const snapshot: InterimPersistenceSnapshot = {
    source: Object.fromEntries(Object.entries(records).filter(([key]) => isInterimSourceKey(key))),
    canonical: Object.fromEntries(Object.entries(records).filter(([key]) => isInterimCanonicalKey(key))),
    checkpoint: { kind: "present", value: raw! },
    historicalAuthorization: descriptor.accepted.agreed.retained.historicalAuthorization,
    priorCredentialPresence: descriptor.accepted.agreed.retained.priorCredentialPresence
  }
  return installationAcceptanceSnapshotMatches(view, { records, snapshot }) ? view : undefined
}
function isConfirmedRecordValue(raw: unknown): raw is ConfirmedRetainedAgreementV2 & JsonObject {
  return consentObject(raw) && isConfirmedRecord(raw)
}

export type RetainedFilterView = {
  readonly kind: "retained-filter-replacement"
  readonly selection: HeldJobSelection
  readonly identity: RetainedFilterJobIdentity
  readonly registration: "unregistered" | "registered"
  readonly checkpoint: "pending" | "completed"
  readonly progress: "accepted" | "terminal"
  readonly current: Agreement
  readonly recoverability: "exact-retained-document"
}

export type RetainedPlaylistView = {
  readonly kind: "retained-playlist-restore"
  readonly selection: HeldJobSelection
  readonly identity: RetainedPlaylistJobIdentity
  readonly current: Agreement
  readonly recoverability: "exact-retained-document"
} & (
  | { readonly registration: "unregistered"; readonly checkpoint: "pending"; readonly progress: "accepted" }
  | { readonly registration: "registered"; readonly checkpoint: "pending"; readonly progress: "accepted" | "terminal" }
  | { readonly registration: "registered"; readonly checkpoint: "completed"; readonly progress: "terminal" }
)

function conflict(records: JsonObject): boolean {
  if (Object.hasOwn(records, pendingAccountRemovalKey)) return true
  const join = readSyncJoinCheckpoint(records[pendingSyncJoinKey])
  return join.kind !== "absent" && !(join.kind === "valid" && join.checkpoint.phase === "off")
}
export function withdrawnFilterSelection(records: JsonObject, ledger: ConsentJobs | undefined): RetainedFilterView | undefined {
  const read = readConsentDevice(records)
  if (!ledger || read.kind !== "supported" || read.control?.state.kind !== "agreed" || !read.device.consent || conflict(records)) return
  const raw = records[interimConversionKey]
  const matches = ledger.jobs.filter(
    job =>
      job.identity.operation.kind === "retained-filter-replacement" &&
      (sameValue(job.identity.operation.record, raw) || sameValue(completedFilterRecord({ ...job.identity, operation: job.identity.operation }), raw))
  )
  if (matches.length > 1 || matches.some(job => job.permission.kind === "done")) return
  const existing = matches[0]
  let identity: RetainedFilterJobIdentity
  if (existing?.identity.operation.kind === "retained-filter-replacement") identity = { ...existing.identity, operation: existing.identity.operation }
  else {
    if (!isAcceptedFilterRecord(raw) || ledger.next >= Number.MAX_SAFE_INTEGER) return
    identity = { deviceId: read.device.id, occurrence: ledger.next, operation: { kind: "retained-filter-replacement", record: raw }, original: raw.basis.checkpoint.agreement.effect.consent }
  }
  if (identity.deviceId !== read.device.id || identity.operation.record.basis.checkpoint.agreement.effect.device.id !== read.device.id) return
  const effect = identity.operation.record.pending.effect
  if (
    ledger.jobs.some(job => {
      if (job.permission.kind === "done" || sameValue(job.identity, identity)) return false
      const operation = job.identity.operation
      if (operation.kind === "retained-filter-replacement") return sameValue(operation.record.pending.effect.key, effect.key) || sameValue(operation.record.pending.effect.item, effect.item)
      if (operation.kind === "retained-playlist-restore") return operation.record.pending.effect.key.acct === effect.key.acct || sameValue(operation.record.pending.effect.item, effect.item)
      if (operation.kind === "account-removal") return operation.record.acct === effect.key.acct
      if (operation.kind === "retained-installation")
        return operation.effect.documents.some(document => document.path === documentKey(effect.key) || document.path === documentKey({ kind: "setup", acct: effect.key.acct }))
      return false
    })
  )
    return
  const progress = existing?.progress.kind ?? "accepted",
    checkpoint = sameValue(raw, identity.operation.record) ? "pending" : "completed"
  if (checkpoint === "completed" && progress !== "terminal") return
  const view: RetainedFilterView = {
    kind: "retained-filter-replacement",
    selection: Object.freeze({ kind: "held-job-selection" }),
    identity,
    registration: existing ? "registered" : "unregistered",
    checkpoint,
    progress,
    current: read.device.consent,
    recoverability: "exact-retained-document"
  }
  return withdrawnFilterDifference(view, records, localSnapshot(records, identity.operation.record)) ? undefined : view
}
export function withdrawnPlaylistSelection(records: JsonObject, ledger: ConsentJobs | undefined): RetainedPlaylistView | undefined {
  const read = readConsentDevice(records)
  if (!ledger || read.kind !== "supported" || read.control?.state.kind !== "agreed" || !read.device.consent || conflict(records)) return
  const raw = records[interimConversionKey]
  const matches = ledger.jobs.filter(
    job =>
      job.identity.operation.kind === "retained-playlist-restore" &&
      (sameValue(job.identity.operation.record, raw) || sameValue(completedPlaylistRecord({ ...job.identity, operation: job.identity.operation }), raw))
  )
  if (matches.length > 1 || matches.some(job => job.permission.kind === "done")) return
  const existing = matches[0]
  let identity: RetainedPlaylistJobIdentity
  if (existing?.identity.operation.kind === "retained-playlist-restore") identity = { ...existing.identity, operation: existing.identity.operation }
  else {
    if (!isAcceptedPlaylistRecord(raw) || ledger.next >= Number.MAX_SAFE_INTEGER) return
    identity = { deviceId: read.device.id, occurrence: ledger.next, operation: { kind: "retained-playlist-restore", record: raw }, original: acceptingPlaylistAgreement(raw).consent }
  }
  if (identity.deviceId !== read.device.id || acceptingPlaylistAgreement(identity.operation.record).device.id !== read.device.id) return
  const effect = identity.operation.record.pending.effect
  if (
    ledger.jobs.some(job => {
      if (job.permission.kind === "done" || sameValue(job.identity, identity)) return false
      const operation = job.identity.operation
      if (operation.kind === "retained-playlist-restore") return sameValue(operation.record.pending.effect.key, effect.key) || sameValue(operation.record.pending.effect.item, effect.item)
      if (operation.kind === "retained-filter-replacement") return operation.record.pending.effect.key.acct === effect.key.acct || sameValue(operation.record.pending.effect.item, effect.item)
      if (operation.kind === "account-removal") return operation.record.acct === effect.key.acct
      if (operation.kind === "retained-installation")
        return operation.effect.documents.some(document => document.path === documentKey(effect.key) || document.path === documentKey({ kind: "setup", acct: effect.key.acct }))
      return false
    })
  )
    return
  const progress = existing?.progress.kind ?? "accepted",
    checkpoint = sameValue(raw, identity.operation.record) ? "pending" : "completed"
  if (checkpoint === "completed" && progress !== "terminal") return
  const base = {
    kind: "retained-playlist-restore",
    selection: Object.freeze({ kind: "held-job-selection" }),
    identity,
    current: read.device.consent,
    recoverability: "exact-retained-document"
  } as const
  let view: RetainedPlaylistView
  if (!existing) view = { ...base, registration: "unregistered", checkpoint: "pending", progress: "accepted" }
  else if (checkpoint === "completed") view = { ...base, registration: "registered", checkpoint, progress: "terminal" }
  else view = { ...base, registration: "registered", checkpoint, progress }
  return withdrawnPlaylistDifference(view, records, localSnapshot(records, identity.operation.record)) ? undefined : view
}
export function localSnapshot(records: JsonObject, accepted: AcceptedFilterRecord | AcceptedPlaylistRecord): InterimPersistenceSnapshot {
  const parsed = readRetainedRecovery(accepted)
  if (parsed.kind !== "recovery") throw new TypeError("Invalid accepted filter checkpoint")
  const original = recoveryRetained(parsed.checkpoint)
  return {
    source: Object.fromEntries(Object.entries(records).filter(([key]) => isInterimSourceKey(key))),
    canonical: Object.fromEntries(Object.entries(records).filter(([key]) => isInterimCanonicalKey(key))),
    checkpoint: { kind: "present", value: records[interimConversionKey] },
    historicalAuthorization: original.historicalAuthorization,
    priorCredentialPresence: original.priorCredentialPresence
  }
}
export function withdrawnFilterDifference(view: Pick<RetainedFilterView, "identity" | "progress" | "current">, records: JsonObject, current: InterimPersistenceSnapshot): boolean {
  const accepted = view.identity.operation.record
  return (
    !isAcceptedFilterRecord(accepted) ||
    conflict(records) ||
    documentDifference({ deviceId: view.identity.deviceId, progress: view.progress, current: view.current }, accepted, completedFilterRecord(view.identity), records, current)
  )
}
export function withdrawnPlaylistDifference(view: Pick<RetainedPlaylistView, "identity" | "progress" | "current">, records: JsonObject, current: InterimPersistenceSnapshot): boolean {
  const accepted = view.identity.operation.record
  return (
    !isAcceptedPlaylistRecord(accepted) ||
    conflict(records) ||
    documentDifference({ deviceId: view.identity.deviceId, progress: view.progress, current: view.current }, accepted, completedPlaylistRecord(view.identity), records, current)
  )
}
function documentDifference(
  view: { readonly deviceId: string; readonly progress: "accepted" | "terminal"; readonly current: Agreement },
  accepted: AcceptedFilterRecord | AcceptedPlaylistRecord,
  completedRecord: CompletedFilterRecord | CompletedPlaylistRecord,
  records: JsonObject,
  current: InterimPersistenceSnapshot
): boolean {
  const parsed = readRetainedRecovery(accepted)
  if (parsed.kind !== "recovery") return true
  const read = readConsentDevice(records),
    original = recoveryRetained(parsed.checkpoint),
    canonical = startingCanonical(parsed.checkpoint.basis.checkpoint)
  if (
    read.kind !== "supported" ||
    read.control?.state.kind !== "agreed" ||
    read.device.id !== view.deviceId ||
    !sameValue(read.device.consent, view.current) ||
    !sameValue(read.control.state.current, view.current) ||
    !canonical ||
    !consentObject(canonical.device)
  )
    return true
  if (
    !sameValue(current.source, original.source) ||
    !sameValue(current.historicalAuthorization, original.historicalAuthorization) ||
    !sameValue(current.priorCredentialPresence, original.priorCredentialPresence) ||
    current.checkpoint.kind !== "present" ||
    !sameValue(current.checkpoint.value, records[interimConversionKey])
  )
    return true
  for (const resolution of accepted.resolutions)
    if (resolution.kind !== "discarded") {
      const key = resolution.effect.key,
        parsed = parseDocumentKey(key.kind === "setup" ? `doc:setup:${key.acct}` : `doc:filter:${key.acct}:${key.playlist}`)
      if (!parsed || !sameValue(key, parsed)) return true
      canonical[documentKey(parsed)] = json(resolution.effect.after)
    }
  const effect = accepted.pending.effect,
    key = effect.key,
    name = documentKey(key),
    history = recoveryHistory(records)
  const pending = sameValue(records[interimConversionKey], accepted),
    completed = sameValue(records[interimConversionKey], completedRecord)
  if ((!pending && !completed) || (completed && view.progress !== "terminal")) return true
  if (view.progress === "terminal") {
    if (!sameValue(records[name], effect.after) || !sameValue(history, effect.history.after)) return true
  } else if ((!sameValue(records[name], effect.before) && !sameValue(records[name], effect.after)) || (!sameValue(history, effect.history.before) && !sameValue(history, effect.history.after)))
    return true
  canonical[name] = json(records[name])
  canonical.device = { ...canonical.device, consent: view.current }
  return (
    (effect.kind === "filter-replacement" && !sameValue(records[documentKey({ kind: "setup", acct: key.acct })], effect.parent)) ||
    !sameValue(current.canonical, canonical) ||
    !sameValue(current.source, Object.fromEntries(Object.entries(records).filter(([key]) => isInterimSourceKey(key)))) ||
    !sameValue(current.canonical, Object.fromEntries(Object.entries(records).filter(([key]) => isInterimCanonicalKey(key))))
  )
}

export type SettingsImportView = {
  readonly kind: "settings-import"
  readonly selection: HeldJobSelection
  readonly occurrence: number | null
  readonly record: JsonObject | null
  readonly original: Agreement | null
  readonly recoverability: "exact-settings-import" | "blocked"
  readonly resume: "current-agreement" | "held" | "blocked"
  readonly observation: "valid" | "invalid" | "newer-version"
  readonly inspection: JsonObject
}

export function importPermissionCurrent(job: ConsentSettingsImportJob, records: JsonObject): boolean {
  const read = readConsentDevice(records),
    permission = job.permission
  return (
    read.kind === "supported" &&
    read.control !== null &&
    read.control.state.kind === "agreed" &&
    read.device.id === job.identity.deviceId &&
    (permission.kind === "armed" || permission.kind === "retiring") &&
    read.control.generation === permission.generation &&
    sameSyncJson(read.control.state.current, permission.current)
  )
}
export function settingsImportWork(records: JsonObject, ledger: ConsentJobs | undefined): SettingsImportView[] {
  const marker = readSettingsImport(records[settingsImportKey]),
    work: SettingsImportView[] = []
  const pending =
    ledger?.jobs.flatMap(job =>
      job.identity.operation.kind === "settings-import" && job.permission.kind !== "done" ? [{ ...job, identity: { ...job.identity, operation: job.identity.operation } }] : []
    ) ?? []
  for (const job of pending) {
    const exact =
      (marker.kind === "valid" && sameSyncJson(importJson(marker.continuation.accepted), job.identity.operation.record)) ||
      (marker.kind === "retired" && marker.receipt.occurrence === job.identity.occurrence && job.progress.kind === "terminal")
    work.push({
      kind: "settings-import",
      selection: Object.freeze({ kind: "held-job-selection" }),
      occurrence: job.identity.occurrence,
      record: job.identity.operation.record,
      original: job.identity.original,
      recoverability: exact ? "exact-settings-import" : "blocked",
      resume: exact ? (importPermissionCurrent(job, records) ? "current-agreement" : "held") : "blocked",
      observation: exact ? "valid" : "invalid",
      inspection: { marker: isJsonValue(records[settingsImportKey]) ? records[settingsImportKey] : null }
    })
  }
  if (
    marker.kind === "invalid" ||
    marker.kind === "newer-version" ||
    (marker.kind === "valid" && !pending.length) ||
    (marker.kind === "retired" &&
      !pending.length &&
      !ledger?.jobs.some(job => job.identity.operation.kind === "settings-import" && job.identity.occurrence === marker.receipt.occurrence && job.permission.kind === "done"))
  ) {
    work.push({
      kind: "settings-import",
      selection: Object.freeze({ kind: "held-job-selection" }),
      occurrence: null,
      record: null,
      original: null,
      recoverability: "blocked",
      resume: "blocked",
      observation: marker.kind === "newer-version" ? "newer-version" : "invalid",
      inspection: { marker: isJsonValue(records[settingsImportKey]) ? records[settingsImportKey] : null }
    })
  }
  return work
}
