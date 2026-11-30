import type { Origin } from "../../shared/contracts/results"
import type { JsonObject } from "../../shared/contracts/json"
import { agreementOrigin } from "./consent-agreement"
import { readConsentDevice, type Agreement } from "./consent-withdrawal"
import { sameSyncJson } from "./sync-write-admission"
import { importJson, parseAcceptedSettingsImport, readSettingsImport, settingsImportKey, type AcceptedSettingsImport } from "./settings-import-persistence"
import type { SettingsImportResult } from "./settings-import-execution"
import { parseConsentJobs, type ConsentJobs, type ConsentSettingsImportJob, type SettingsImportIdentity } from "./consent-jobs"
import { classifyConsentWork, type SettingsImportView } from "./consent-work"
import { isJsonObject } from "../../shared/contracts/json"

export function importJob(ledger: ConsentJobs, occurrence: number): ConsentSettingsImportJob | undefined {
  const job = ledger.jobs.find(entry => entry.identity.occurrence === occurrence)
  return job?.identity.operation.kind === "settings-import" ? { ...job, identity: { ...job.identity, operation: job.identity.operation } } : undefined
}

const recoveryAuthority = Symbol("settings-import-recovery-authority")
export type ExactSettingsImportPermit = { readonly [recoveryAuthority]: true }
type RecoveryBinding = { readonly accepted: AcceptedSettingsImport; readonly records: JsonObject; readonly current: Agreement; readonly generation: number }
const permits = new WeakMap<ExactSettingsImportPermit, RecoveryBinding>()
export function consumeSettingsImportPermit(permit: ExactSettingsImportPermit): RecoveryBinding | undefined {
  const binding = permits.get(permit)
  permits.delete(permit)
  return binding
}
export type ImportRecoveryOutcome =
  | {
      readonly kind: "recovered"
      readonly job: SettingsImportIdentity
      readonly completion: { readonly operation: "settings-import"; readonly result: Extract<SettingsImportResult, { kind: "committed" }> }
      readonly remaining: readonly import("./consent-work").HeldWorkView[]
    }
  | { readonly kind: "authorized-pending"; readonly job: SettingsImportIdentity; readonly reason: "executor"; readonly observation: SettingsImportResult }

export async function recoverSettingsImport(
  deps: {
    observe(): Promise<Readonly<Record<string, unknown>>>
    stopped(): boolean
    revision(): number
    executeSettingsImport?(permit: ExactSettingsImportPermit): Promise<SettingsImportResult>
  },
  origin: Extract<Origin, { kind: "ui" }>,
  capture: { readonly origin: Extract<Origin, { kind: "ui" }>; readonly records: JsonObject; readonly revision: number },
  selected: SettingsImportView
): Promise<
  ImportRecoveryOutcome | { readonly kind: "unavailable"; readonly reason: "stale" | "disposed" | "unsupported-recovery" } | { readonly kind: "refused"; readonly reason: "private" | "not-agreed" }
> {
  if (!agreementOrigin(origin) || origin.incognito) return { kind: "refused", reason: "private" }
  if (!deps.executeSettingsImport || selected.recoverability !== "exact-settings-import" || !selected.record) return { kind: "unavailable", reason: "unsupported-recovery" }
  try {
    const records = await deps.observe(),
      accepted = parseAcceptedSettingsImport(selected.record)
    if (deps.stopped()) return { kind: "unavailable", reason: "disposed" }
    if (!accepted || !isJsonObject(records) || capture.revision !== deps.revision() || !sameSyncJson(origin, capture.origin) || !sameSyncJson(records, capture.records))
      return { kind: "unavailable", reason: "stale" }
    const read = readConsentDevice(records)
    if (read.kind !== "supported" || !read.control || read.control.state.kind !== "agreed" || !read.device.consent) return { kind: "refused", reason: "not-agreed" }
    const permit: ExactSettingsImportPermit = Object.freeze({ [recoveryAuthority]: true })
    permits.set(permit, { accepted, records: importJson(records), current: read.device.consent, generation: read.control.generation })
    let result: SettingsImportResult
    try {
      result = await deps.executeSettingsImport(permit)
    } catch {
      result = { kind: "unconfirmed", stage: "authorize", cause: "read-failed", write: "rejected" }
    } finally {
      permits.delete(permit)
    }
    const job: SettingsImportIdentity = {
      deviceId: accepted.control.deviceId,
      occurrence: accepted.occurrence,
      operation: { kind: "settings-import", record: importJson(accepted) },
      original: accepted.original
    }
    const after = await deps.observe()
    if (result.kind === "unavailable" && isJsonObject(after) && sameSyncJson(after, records)) return { kind: "unavailable", reason: deps.stopped() ? "disposed" : "stale" }
    const terminal = isJsonObject(after) && readSettingsImport(after[settingsImportKey])
    const ledger = isJsonObject(after) && parseConsentJobs(after["consent:jobs"])
    const completed = ledger && importJob(ledger, accepted.occurrence)
    const current = readConsentDevice(after)
    if (
      !deps.stopped() &&
      result.kind === "committed" &&
      isJsonObject(after) &&
      terminal &&
      terminal.kind === "retired" &&
      terminal.receipt.occurrence === accepted.occurrence &&
      completed &&
      completed.permission.kind === "done" &&
      sameSyncJson(completed.identity.operation.record, importJson(accepted)) &&
      current.kind === "supported" &&
      current.control?.state.kind === "agreed" &&
      current.control.generation === read.control.generation &&
      sameSyncJson(current.control.state.current, read.device.consent)
    ) {
      return { kind: "recovered", job, completion: { operation: "settings-import", result }, remaining: classifyConsentWork(after) }
    }
    return { kind: "authorized-pending", job, reason: "executor", observation: result }
  } catch {
    return { kind: "unavailable", reason: deps.stopped() ? "disposed" : "stale" }
  }
}
