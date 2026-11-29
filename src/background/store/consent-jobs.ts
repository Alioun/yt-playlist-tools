import { sameConsentValue as sameValue, consentObject, isAgreement, type Agreement } from "./consent-withdrawal"
import type { Snapshot } from "../../shared/model/settings-view"
import { isJsonValue, type JsonObject } from "../../shared/contracts/json"
import { sameSyncJson } from "./sync-write-admission"
import { readRetainedInterim, retainedAgreementDevice, type RetainedInterim, type AcceptedRetainedAgreementV2 } from "./interim-persistence"
import { deriveInterimInstallationEffect, type AcceptedRetainedInstallationV3, type InterimInstallationEffect } from "./interim-installation"
import { parsePendingAccountRemoval } from "./account-removal-record"
import { readRetainedCheckpoint } from "./interim-checkpoint"
import {
  parseRetainedFilterIdentity,
  parseRetainedPlaylistIdentity,
  isAcceptedFilterRecord,
  isAcceptedPlaylistRecord,
  type RetainedFilterJobIdentity,
  type RegisteredDocumentWitness,
  type RetainedPlaylistJobIdentity
} from "./withdrawn-document-record"
import { importCounter, importJson, importObject, parseAcceptedSettingsImport } from "./settings-import-persistence"

export const consentJobsKey = "consent:jobs"
export type RemovalJobIdentity = {
  readonly deviceId: string
  readonly occurrence: number
  readonly operation: { readonly kind: "account-removal"; readonly record: JsonObject }
  readonly original: Agreement
}
export type Permission =
  | { readonly kind: "held" }
  | { readonly kind: "done" }
  | { readonly kind: "prepared"; readonly generation: number; readonly current: Agreement }
  | { readonly kind: "armed"; readonly generation: number; readonly current: Agreement }
  | { readonly kind: "retiring"; readonly generation: number; readonly current: Agreement }
export type RetainedAgreementJobIdentity = {
  readonly deviceId: string
  readonly occurrence: number
  readonly operation: { readonly kind: "retained-agreement"; readonly record: JsonObject }
  readonly original: Agreement
}
export type ConsentRetainedAgreementJob =
  | { readonly identity: RetainedAgreementJobIdentity; readonly progress: { readonly kind: "accepted" }; readonly permission: Extract<Permission, { kind: "held" | "prepared" | "armed" }> }
  | { readonly identity: RetainedAgreementJobIdentity; readonly progress: { readonly kind: "terminal" }; readonly permission: Exclude<Permission, { kind: "held" }> }
export type RetainedInstallationJobIdentity = {
  readonly deviceId: string
  readonly occurrence: number
  readonly operation: { readonly kind: "retained-installation"; readonly record: AcceptedRetainedInstallationV3 & JsonObject; readonly effect: InterimInstallationEffect & JsonObject }
  readonly original: Agreement
}
export type RetainedInstallationDescriptor = {
  readonly kind: "retained-installation"
  readonly deviceId: string
  readonly accepted: AcceptedRetainedInstallationV3 & JsonObject
  readonly effect: InterimInstallationEffect & JsonObject
}
export type ConsentRetainedInstallationJob =
  | { readonly identity: RetainedInstallationJobIdentity; readonly progress: { readonly kind: "accepted" }; readonly permission: Extract<Permission, { kind: "held" | "prepared" | "armed" }> }
  | { readonly identity: RetainedInstallationJobIdentity; readonly progress: { readonly kind: "terminal" }; readonly permission: Exclude<Permission, { kind: "held" }> }
export type ConsentJob = ConsentSettingsImportJob | ConsentRemovalJob | ConsentRetainedAgreementJob | ConsentRetainedInstallationJob | ConsentRetainedFilterJob | ConsentRetainedPlaylistJob
export type ConsentRemovalJob = {
  readonly identity: RemovalJobIdentity
  readonly progress: { readonly kind: "accepted" | "terminal" }
  readonly permission: Permission
}
export type RetainedV1Descriptor = {
  readonly kind: "retained-v1-acceptance"
  readonly deviceId: string
  readonly retained: RetainedInterim & JsonObject
  readonly accepted: AcceptedRetainedAgreementV2 & JsonObject
  readonly proposedUnder: { readonly generation: number; readonly current: Agreement }
}
export type ConsentRetainedV1Proposal =
  | {
      readonly descriptor: RetainedV1Descriptor
      readonly registration: { readonly kind: "unregistered"; readonly expectedNext: number }
      readonly permission: Extract<Permission, { kind: "prepared" | "armed" }>
    }
  | { readonly descriptor: RetainedV1Descriptor; readonly registration: { readonly kind: "registered"; readonly occurrence: number } }
type ConsentJobsBase = { readonly v: 1; readonly kind: "consent-jobs"; readonly deviceId: string; readonly next: number; readonly jobs: ConsentJob[] }
export type ConsentRetainedInstallationProposal =
  | {
      readonly descriptor: RetainedInstallationDescriptor
      readonly registration: { readonly kind: "unregistered"; readonly expectedNext: number }
      readonly permission: Extract<Permission, { kind: "prepared" | "armed" }>
    }
  | { readonly descriptor: RetainedInstallationDescriptor; readonly registration: { readonly kind: "registered"; readonly occurrence: number } }
export type ConsentJobs = ConsentJobsBase & {
  readonly retainedV1?: ConsentRetainedV1Proposal
  readonly retainedInstallation?: ConsentRetainedInstallationProposal
  readonly retainedDocuments?: RegisteredDocumentWitness[]
}

function integer(raw: unknown): raw is number {
  return typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0
}
function exact(raw: JsonObject, keys: readonly string[]): boolean {
  return keys.length === Object.keys(raw).length && keys.every(key => Object.hasOwn(raw, key))
}
export function parseConsentJobs(raw: unknown): ConsentJobs | undefined {
  if (
    !consentObject(raw) ||
    !exact(raw, ["v", "kind", "deviceId", "next", "jobs", ...["retainedV1", "retainedInstallation", "retainedDocuments"].filter(key => Object.hasOwn(raw, key))]) ||
    raw.v !== 1 ||
    raw.kind !== "consent-jobs" ||
    typeof raw.deviceId !== "string" ||
    !raw.deviceId ||
    !integer(raw.next) ||
    !Array.isArray(raw.jobs)
  )
    return
  const jobs: ConsentJob[] = [],
    occurrences = new Set<number>()
  for (const entry of raw.jobs) {
    if (!consentObject(entry) || !exact(entry, ["identity", "progress", "permission"]) || !consentObject(entry.identity) || !consentObject(entry.progress) || !consentObject(entry.permission)) return
    const id = entry.identity,
      progress = entry.progress,
      permission = entry.permission
    if (
      !exact(id, ["deviceId", "occurrence", "operation", "original"]) ||
      id.deviceId !== raw.deviceId ||
      !integer(id.occurrence) ||
      id.occurrence >= raw.next ||
      occurrences.has(id.occurrence) ||
      !consentObject(id.operation) ||
      !exact(id.operation, id.operation.kind === "retained-installation" ? ["kind", "record", "effect"] : ["kind", "record"]) ||
      !isAgreement(id.original)
    )
      return
    if (!exact(progress, ["kind"]) || (progress.kind !== "accepted" && progress.kind !== "terminal")) return
    let identity: SettingsImportIdentity | RemovalJobIdentity | RetainedAgreementJobIdentity | RetainedInstallationJobIdentity | RetainedFilterJobIdentity | RetainedPlaylistJobIdentity
    if (id.operation.kind === "settings-import") {
      const parsed = parseSettingsImportIdentity(id)
      if (!parsed) return
      identity = parsed
    } else if (id.operation.kind === "account-removal") {
      const parsed = parsePendingAccountRemoval(id.operation.record)
      if (!parsed || parsed.record.deviceId !== id.deviceId || !sameSyncJson(parsed.record.consent, id.original)) return
      identity = { deviceId: id.deviceId, occurrence: id.occurrence, operation: { kind: "account-removal", record: parsed.raw }, original: { ...id.original } }
    } else if (id.operation.kind === "retained-agreement") {
      const parsed = readRetainedCheckpoint(id.operation.record)
      if (
        !consentObject(id.operation.record) ||
        parsed.kind !== "agreement" ||
        parsed.checkpoint.agreement.kind !== "accepted" ||
        !sameValue(Object.getOwnPropertyDescriptor(parsed.checkpoint.agreement.effect.device, "id")?.value, id.deviceId) ||
        !sameSyncJson(parsed.checkpoint.agreement.effect.consent, id.original)
      )
        return
      identity = { deviceId: id.deviceId, occurrence: id.occurrence, operation: { kind: "retained-agreement", record: id.operation.record }, original: { ...id.original } }
    } else if (id.operation.kind === "retained-installation") {
      const record = id.operation.record
      if (!isAcceptedInstallation(record)) return
      const accepted = record as unknown as Snapshot<AcceptedRetainedInstallationV3>
      const derived = deriveInterimInstallationEffect(accepted.agreed)
      if (
        derived.kind !== "effect" ||
        !consentObject(derived.effect) ||
        !sameValue(derived.effect, id.operation.effect) ||
        !sameValue(record.agreed.agreement.effect.device.id, id.deviceId) ||
        !sameValue(record.agreed.agreement.effect.consent, id.original)
      )
        return
      identity = { deviceId: id.deviceId, occurrence: id.occurrence, operation: { kind: "retained-installation", record, effect: derived.effect }, original: { ...id.original } }
    } else if (id.operation.kind === "retained-filter-replacement") {
      const parsed = parseRetainedFilterIdentity(id)
      if (!parsed) return
      identity = parsed
    } else if (id.operation.kind === "retained-playlist-restore") {
      const parsed = parseRetainedPlaylistIdentity(id)
      if (!parsed) return
      identity = parsed
    } else return
    let permit: Permission
    if ((permission.kind === "held" || permission.kind === "done") && exact(permission, ["kind"])) permit = { kind: permission.kind }
    else if (
      (permission.kind === "prepared" || permission.kind === "armed" || permission.kind === "retiring") &&
      exact(permission, ["kind", "generation", "current"]) &&
      integer(permission.generation) &&
      isAgreement(permission.current)
    )
      permit = { kind: permission.kind, generation: permission.generation, current: { ...permission.current } }
    else return
    if (((permit.kind === "done" || permit.kind === "retiring") && progress.kind !== "terminal") || (permit.kind === "held" && progress.kind === "terminal")) return
    occurrences.add(id.occurrence)
    if (identity.operation.kind === "settings-import") {
      jobs.push({ identity: { ...identity, operation: identity.operation }, progress: { kind: progress.kind }, permission: permit })
    } else if (identity.operation.kind === "account-removal") {
      jobs.push({ identity: { ...identity, operation: identity.operation }, progress: { kind: progress.kind }, permission: permit })
    } else if (identity.operation.kind === "retained-filter-replacement") {
      const filterIdentity = { ...identity, operation: identity.operation }
      if (progress.kind === "accepted" && (permit.kind === "held" || permit.kind === "prepared" || permit.kind === "armed"))
        jobs.push({ identity: filterIdentity, progress: { kind: "accepted" }, permission: permit })
      else if (progress.kind === "terminal" && permit.kind !== "held") jobs.push({ identity: filterIdentity, progress: { kind: "terminal" }, permission: permit })
      else return
    } else if (identity.operation.kind === "retained-playlist-restore") {
      const filterIdentity = { ...identity, operation: identity.operation }
      if (progress.kind === "accepted" && (permit.kind === "held" || permit.kind === "prepared" || permit.kind === "armed"))
        jobs.push({ identity: filterIdentity, progress: { kind: "accepted" }, permission: permit })
      else if (progress.kind === "terminal" && permit.kind !== "held") jobs.push({ identity: filterIdentity, progress: { kind: "terminal" }, permission: permit })
      else return
    } else if (identity.operation.kind === "retained-installation") {
      const installationIdentity = { ...identity, operation: identity.operation }
      if (progress.kind === "accepted" && (permit.kind === "held" || permit.kind === "prepared" || permit.kind === "armed"))
        jobs.push({ identity: installationIdentity, progress: { kind: "accepted" }, permission: permit })
      else if (progress.kind === "terminal" && permit.kind !== "held") jobs.push({ identity: installationIdentity, progress: { kind: "terminal" }, permission: permit })
      else return
    } else if (progress.kind === "accepted" && (permit.kind === "held" || permit.kind === "prepared" || permit.kind === "armed")) {
      jobs.push({ identity: { ...identity, operation: identity.operation }, progress: { kind: "accepted" }, permission: permit })
    } else if (progress.kind === "terminal" && permit.kind !== "held") {
      jobs.push({ identity: { ...identity, operation: identity.operation }, progress: { kind: "terminal" }, permission: permit })
    } else return
  }
  const base = { v: 1, kind: "consent-jobs", deviceId: raw.deviceId, next: raw.next, jobs } as const
  let ledger: ConsentJobs = base
  if (Object.hasOwn(raw, "retainedV1")) {
    const proposal = parseV1Proposal(raw.retainedV1, ledger)
    if (!proposal) return
    ledger = { ...ledger, retainedV1: proposal }
  }
  if (Object.hasOwn(raw, "retainedInstallation")) {
    const proposal = parseInstallationProposal(raw.retainedInstallation, ledger)
    if (!proposal) return
    ledger = { ...ledger, retainedInstallation: proposal }
  }
  if (Object.hasOwn(raw, "retainedDocuments")) {
    const witnesses = parseRegisteredDocumentWitnesses(raw.retainedDocuments, ledger)
    if (!witnesses) return
    ledger = { ...ledger, retainedDocuments: witnesses }
  } else if (jobs.some(job => job.identity.operation.kind === "retained-filter-replacement" || job.identity.operation.kind === "retained-playlist-restore")) return
  return ledger
}
export function installationIdentity(descriptor: RetainedInstallationDescriptor, occurrence: number): RetainedInstallationJobIdentity {
  return {
    deviceId: descriptor.deviceId,
    occurrence,
    operation: { kind: "retained-installation", record: descriptor.accepted, effect: descriptor.effect },
    original: descriptor.accepted.agreed.agreement.effect.consent
  }
}
function parseInstallationProposal(raw: unknown, ledger: ConsentJobs): ConsentRetainedInstallationProposal | undefined {
  if (!consentObject(raw) || !consentObject(raw.descriptor) || !consentObject(raw.registration)) return
  const descriptor = raw.descriptor,
    registration = raw.registration
  if (!exact(descriptor, ["kind", "deviceId", "accepted", "effect"]) || descriptor.kind !== "retained-installation" || descriptor.deviceId !== ledger.deviceId) return
  if (registration.kind === "registered") {
    if (!exact(raw, ["descriptor", "registration"]) || !exact(registration, ["kind", "occurrence"]) || !integer(registration.occurrence) || registration.occurrence >= ledger.next) return
    const entry = ledger.jobs.find(job => job.identity.occurrence === registration.occurrence)
    if (
      !entry ||
      entry.identity.operation.kind !== "retained-installation" ||
      !sameValue(entry.identity.operation.record, descriptor.accepted) ||
      !sameValue(entry.identity.operation.effect, descriptor.effect) ||
      ledger.jobs.filter(job => job.identity.operation.kind === "retained-installation" && sameValue(job.identity.operation.record, descriptor.accepted)).length !== 1
    )
      return
    const checked: RetainedInstallationDescriptor = { kind: "retained-installation", deviceId: ledger.deviceId, accepted: entry.identity.operation.record, effect: entry.identity.operation.effect }
    return { descriptor: checked, registration: { kind: "registered", occurrence: registration.occurrence } }
  }
  if (!isAcceptedInstallation(descriptor.accepted)) return
  const accepted = descriptor.accepted as unknown as Snapshot<AcceptedRetainedInstallationV3>
  const derived = deriveInterimInstallationEffect(accepted.agreed)
  if (
    derived.kind !== "effect" ||
    !consentObject(derived.effect) ||
    !sameValue(derived.effect, descriptor.effect) ||
    !sameValue(descriptor.accepted.agreed.agreement.effect.device.id, ledger.deviceId)
  )
    return
  const checked: RetainedInstallationDescriptor = { kind: "retained-installation", deviceId: ledger.deviceId, accepted: descriptor.accepted, effect: derived.effect }
  if (registration.kind === "unregistered") {
    const permission = raw.permission
    if (
      !exact(raw, ["descriptor", "registration", "permission"]) ||
      !exact(registration, ["kind", "expectedNext"]) ||
      !integer(registration.expectedNext) ||
      !consentObject(permission) ||
      !exact(permission, ["kind", "generation", "current"]) ||
      (permission.kind !== "prepared" && permission.kind !== "armed") ||
      !integer(permission.generation) ||
      !isAgreement(permission.current)
    )
      return
    return {
      descriptor: checked,
      registration: { kind: "unregistered", expectedNext: registration.expectedNext },
      permission: { kind: permission.kind, generation: permission.generation, current: permission.current }
    }
  }
}
export function isV1(raw: unknown): raw is RetainedInterim & JsonObject {
  return consentObject(raw) && readRetainedInterim(raw).kind === "valid"
}
export function isAcceptedV2(raw: unknown): raw is AcceptedRetainedAgreementV2 & JsonObject {
  if (!consentObject(raw)) return false
  const parsed = readRetainedCheckpoint(raw)
  return parsed.kind === "agreement" && parsed.checkpoint.agreement.kind === "accepted"
}
function parseV1Proposal(raw: unknown, ledger: ConsentJobs): ConsentRetainedV1Proposal | undefined {
  if (!consentObject(raw) || !consentObject(raw.descriptor) || !consentObject(raw.registration)) return
  const descriptor = raw.descriptor,
    registration = raw.registration,
    under = descriptor.proposedUnder
  if (
    !exact(descriptor, ["kind", "deviceId", "retained", "accepted", "proposedUnder"]) ||
    descriptor.kind !== "retained-v1-acceptance" ||
    descriptor.deviceId !== ledger.deviceId ||
    !consentObject(under) ||
    !exact(under, ["generation", "current"]) ||
    !integer(under.generation) ||
    !isAgreement(under.current) ||
    !isV1(descriptor.retained) ||
    !isAcceptedV2(descriptor.accepted)
  )
    return
  const retained = descriptor.retained,
    accepted = descriptor.accepted,
    parsedRetained = readRetainedInterim(retained)
  if (parsedRetained.kind !== "valid") return
  const device = retainedAgreementDevice(parsedRetained.checkpoint, under.current)
  if (!device || device.id !== ledger.deviceId || !sameValue(accepted, { v: 2, kind: "retained-interim", retained, agreement: { kind: "accepted", effect: { consent: under.current, device } } }))
    return
  const checked: RetainedV1Descriptor = { kind: "retained-v1-acceptance", deviceId: ledger.deviceId, retained, accepted, proposedUnder: { generation: under.generation, current: under.current } }
  if (registration.kind === "unregistered") {
    const permission = raw.permission
    if (
      !exact(raw, ["descriptor", "registration", "permission"]) ||
      !exact(registration, ["kind", "expectedNext"]) ||
      !integer(registration.expectedNext) ||
      !consentObject(permission) ||
      !exact(permission, ["kind", "generation", "current"]) ||
      (permission.kind !== "prepared" && permission.kind !== "armed") ||
      !integer(permission.generation) ||
      !isAgreement(permission.current)
    )
      return
    return {
      descriptor: checked,
      registration: { kind: "unregistered", expectedNext: registration.expectedNext },
      permission: { kind: permission.kind, generation: permission.generation, current: permission.current }
    }
  }
  if (
    registration.kind !== "registered" ||
    !exact(raw, ["descriptor", "registration"]) ||
    !exact(registration, ["kind", "occurrence"]) ||
    !integer(registration.occurrence) ||
    registration.occurrence >= ledger.next
  )
    return
  const identity = v1ReceiptIdentity(checked, registration.occurrence)
  if (ledger.jobs.filter(job => sameValue(job.identity, identity)).length !== 1) return
  return { descriptor: checked, registration: { kind: "registered", occurrence: registration.occurrence } }
}
export function v1ReceiptIdentity(proposal: RetainedV1Descriptor, occurrence: number): RetainedAgreementJobIdentity {
  return { deviceId: proposal.deviceId, occurrence, operation: { kind: "retained-agreement", record: proposal.accepted }, original: proposal.accepted.agreement.effect.consent }
}
export function jobsFor(records: JsonObject, deviceId: string): ConsentJobs | undefined {
  if (!Object.hasOwn(records, consentJobsKey)) return { v: 1, kind: "consent-jobs", deviceId, next: 0, jobs: [] }
  const jobs = parseConsentJobs(records[consentJobsKey])
  return jobs?.deviceId === deviceId ? jobs : undefined
}

function isRetainedLedger(raw: unknown): raw is ConsentJobs & JsonObject {
  return parseConsentJobs(raw) !== undefined
}
export function retainedLedgerFor(records: JsonObject, deviceId: string): ConsentJobs | undefined {
  if (!Object.hasOwn(records, consentJobsKey)) return { v: 1, kind: "consent-jobs", deviceId, next: 0, jobs: [] }
  const raw = records[consentJobsKey]
  return isRetainedLedger(raw) && raw.deviceId === deviceId ? raw : undefined
}

export function isAcceptedInstallation(raw: unknown): raw is AcceptedRetainedInstallationV3 & JsonObject {
  if (!consentObject(raw)) return false
  const parsed = readRetainedCheckpoint(raw)
  return parsed.kind === "installation" && parsed.checkpoint.installation.kind === "accepted"
}

export type ConsentRetainedFilterJob =
  | { readonly identity: RetainedFilterJobIdentity; readonly progress: { readonly kind: "accepted" }; readonly permission: Extract<Permission, { kind: "held" | "prepared" | "armed" }> }
  | { readonly identity: RetainedFilterJobIdentity; readonly progress: { readonly kind: "terminal" }; readonly permission: Exclude<Permission, { kind: "held" }> }

export type ConsentRetainedPlaylistJob =
  | { readonly identity: RetainedPlaylistJobIdentity; readonly progress: { readonly kind: "accepted" }; readonly permission: Extract<Permission, { kind: "held" | "prepared" | "armed" }> }
  | { readonly identity: RetainedPlaylistJobIdentity; readonly progress: { readonly kind: "terminal" }; readonly permission: Exclude<Permission, { kind: "held" }> }

export function retainedFilterJob(ledger: ConsentJobs, identity: RetainedFilterJobIdentity): ConsentRetainedFilterJob | undefined {
  for (const job of ledger.jobs)
    if (job.identity.operation.kind === "retained-filter-replacement" && sameValue(job.identity, identity)) {
      const ownIdentity = { ...job.identity, operation: job.identity.operation }
      if (job.progress.kind === "accepted" && (job.permission.kind === "held" || job.permission.kind === "prepared" || job.permission.kind === "armed"))
        return { ...job, identity: ownIdentity, progress: { kind: "accepted" }, permission: job.permission }
      if (job.progress.kind === "terminal" && job.permission.kind !== "held") return { ...job, identity: ownIdentity, progress: { kind: "terminal" }, permission: job.permission }
    }
}
export function retainedPlaylistJob(ledger: ConsentJobs, identity: RetainedPlaylistJobIdentity): ConsentRetainedPlaylistJob | undefined {
  for (const job of ledger.jobs)
    if (job.identity.operation.kind === "retained-playlist-restore" && sameValue(job.identity, identity)) {
      const ownIdentity = { ...job.identity, operation: job.identity.operation }
      if (job.progress.kind === "accepted" && (job.permission.kind === "held" || job.permission.kind === "prepared" || job.permission.kind === "armed"))
        return { ...job, identity: ownIdentity, progress: { kind: "accepted" }, permission: job.permission }
      if (job.progress.kind === "terminal" && job.permission.kind !== "held") return { ...job, identity: ownIdentity, progress: { kind: "terminal" }, permission: job.permission }
    }
}
export function replaceJob(ledger: ConsentJobs, entry: ConsentJob): ConsentJobs {
  return { ...ledger, jobs: ledger.jobs.map(job => (job.identity.occurrence === entry.identity.occurrence ? entry : job)) }
}

export function parseRegisteredDocumentWitnesses(raw: unknown, ledger: ConsentJobs): RegisteredDocumentWitness[] | undefined {
  const jobs = ledger.jobs.filter(job => job.identity.operation.kind === "retained-filter-replacement" || job.identity.operation.kind === "retained-playlist-restore")
  if (!Array.isArray(raw) || raw.length !== jobs.length) return
  const witnesses: RegisteredDocumentWitness[] = [],
    occurrences = new Set<number>()
  for (const value of raw) {
    if (!consentObject(value) || !exact(value, ["descriptor", "registration"]) || !consentObject(value.descriptor) || !consentObject(value.registration)) return
    const d = value.descriptor,
      r = value.registration
    if (
      !exact(d, ["kind", "deviceId", "accepted"]) ||
      d.deviceId !== ledger.deviceId ||
      !exact(r, ["kind", "occurrence"]) ||
      r.kind !== "registered" ||
      !integer(r.occurrence) ||
      occurrences.has(r.occurrence)
    )
      return
    const job = jobs.find(job => job.identity.occurrence === r.occurrence)
    if (!job || job.identity.operation.kind !== d.kind || !sameValue(job.identity.operation.record, d.accepted) || witnesses.some(w => sameValue(w.descriptor, d))) return
    const registration = { kind: "registered", occurrence: r.occurrence } as const
    if (d.kind === "retained-filter-replacement" && isAcceptedFilterRecord(d.accepted)) witnesses.push({ descriptor: { kind: d.kind, deviceId: ledger.deviceId, accepted: d.accepted }, registration })
    else if (d.kind === "retained-playlist-restore" && isAcceptedPlaylistRecord(d.accepted))
      witnesses.push({ descriptor: { kind: d.kind, deviceId: ledger.deviceId, accepted: d.accepted }, registration })
    else return
    occurrences.add(r.occurrence)
  }
  return witnesses
}

export type SettingsImportIdentity = {
  readonly deviceId: string
  readonly occurrence: number
  readonly operation: { readonly kind: "settings-import"; readonly record: JsonObject }
  readonly original: Agreement
}
export type ConsentSettingsImportJob = {
  readonly identity: SettingsImportIdentity
  readonly progress: { readonly kind: "accepted" | "terminal" }
  readonly permission: Permission
}

export function parseSettingsImportIdentity(raw: unknown): SettingsImportIdentity | undefined {
  if (
    !importObject(raw) ||
    Object.keys(raw).length !== 4 ||
    typeof raw.deviceId !== "string" ||
    !importCounter(raw.occurrence) ||
    !importObject(raw.operation) ||
    Object.keys(raw.operation).length !== 2 ||
    raw.operation.kind !== "settings-import"
  )
    return
  const record = parseAcceptedSettingsImport(raw.operation.record)
  if (!record || record.occurrence !== raw.occurrence || record.control.deviceId !== raw.deviceId || !isJsonValue(raw.original) || !sameSyncJson(record.original, raw.original)) return
  return { deviceId: raw.deviceId, occurrence: raw.occurrence, operation: { kind: "settings-import", record: importJson(record) }, original: record.original }
}
