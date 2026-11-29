import { isJsonValue, type JsonObject } from "../../shared/contracts/json"
import { decodeSyncState } from "../../shared/model"
import type { Snapshot } from "../../shared/model/settings-view"
import { detachAgreement } from "./consent-agreement"
import { readInterimInstallationHistory } from "./interim-installation"
import { interimConversionKey, isInterimCanonicalKey, isInterimSourceKey } from "./interim-persistence"
import { LEGACY_DELETE_KEYS } from "./legacy"
import { pendingSyncJoinKey, readSyncJoinCheckpoint } from "./sync-join-persistence"
import { sameSyncJson } from "./sync-write-admission"
import {
  archiveRetained,
  type InstalledRetainedV3,
  type RetainedCanonicalAuthorityV5,
  type FixtureRetirementReceipt,
  type RetainedArchiveV5,
  type AuthorityAnchorV5,
  type CompletedRecoveryV4
} from "./interim-recovery-record"
import { readRetainedCheckpoint } from "./interim-checkpoint"

export type RetainedAuthorityClass = { readonly kind: "none" } | { readonly kind: "held" } | { readonly kind: "canonical-archive"; readonly checkpoint: Snapshot<RetainedCanonicalAuthorityV5> }

export type RetainedControllerCapability = { assertCurrent(): Promise<"current" | "lost">; release(): Promise<void> }
export type CanonicalOwnerCapability = { assertCurrent(): Promise<"current" | "lost">; release(): Promise<void> }
export type CanonicalAuthorityHost =
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "fixture"
      observeSource(input: { readonly source: JsonObject }): Promise<{ readonly kind: "source-epoch"; readonly sourceEpoch: string } | { readonly kind: "unavailable" }>
      begin(
        input: { readonly kind: "new"; readonly sourceEpoch: string } | { readonly kind: "resume"; readonly sourceEpoch: string; readonly handoffId: string }
      ): Promise<{ readonly kind: "controller"; readonly handoffId: string; readonly sourceEpoch: string; readonly capability: RetainedControllerCapability } | { readonly kind: "unavailable" }>
      retire(input: { readonly handoffId: string; readonly sourceEpoch: string }): Promise<{ readonly kind: "retired"; readonly receipt: FixtureRetirementReceipt } | { readonly kind: "unconfirmed" }>
      acquire(input: {
        readonly handoffId: string
        readonly sourceEpoch: string
      }): Promise<{ readonly kind: "exclusive"; readonly capability: CanonicalOwnerCapability } | { readonly kind: "unavailable" }>
    }

export type CanonicalAuthorityReview = { readonly kind: "canonical-authority-review" }
export type CanonicalAuthorityUnavailable = {
  readonly kind: "unavailable"
  readonly reason:
    | "consent-held"
    | "startup"
    | "disposed"
    | "stale"
    | "newer-layout"
    | "newer-version"
    | "retention"
    | "installation-required"
    | "pending-agreement"
    | "pending-installation"
    | "pending-removal"
    | "pending-join"
    | "pending-recovery"
    | "uncertain"
    | "sync-writer-required"
    | "authority-host"
    | "controller"
    | "inventory"
    | "history"
}
export type CanonicalAuthorityRead =
  | { readonly kind: "review"; readonly review: CanonicalAuthorityReview; readonly canonical: Snapshot<JsonObject>; readonly recovery: "retained-inactive"; readonly activation: "held" }
  | { readonly kind: "pending"; readonly action: "resume-retained-authority"; readonly activation: "held" }
  | { readonly kind: "canonical"; readonly recovery: "retained-inactive" }
  | { readonly kind: "refused"; readonly reason: "private" | "invalid" }
  | CanonicalAuthorityUnavailable
export type CanonicalAuthorityWrite = { readonly kind: "resolved" } | { readonly kind: "rejected"; readonly error: unknown }
export type CanonicalAuthorityStage = "accept" | "retire" | "record"
export type CanonicalAuthorityResult =
  | { readonly kind: "restart-required"; readonly activation: "held"; readonly mutations: readonly { readonly stage: CanonicalAuthorityStage; readonly write: CanonicalAuthorityWrite }[] }
  | CanonicalAuthorityUnavailable
  | { readonly kind: "refused"; readonly reason: "private" | "invalid" }
  | { readonly kind: "failed"; readonly stage: "before-set"; readonly error: unknown }
  | { readonly kind: "failed"; readonly stage: CanonicalAuthorityStage; readonly write: Extract<CanonicalAuthorityWrite, { kind: "rejected" }> }
  | {
      readonly kind: "unconfirmed"
      readonly stage: CanonicalAuthorityStage
      readonly write: CanonicalAuthorityWrite
      readonly cause: { readonly kind: "authority" | "readback" | "stopped" } | { readonly kind: "read-failed"; readonly error: unknown }
    }

function object(raw: unknown): raw is JsonObject {
  return raw !== null && typeof raw === "object" && !Array.isArray(raw) && isJsonValue(raw)
}
function same(a: unknown, b: unknown): boolean {
  return isJsonValue(a) && isJsonValue(b) && sameSyncJson(a, b)
}
const markerKeys = ["savedAccountKeys", "sessionConsent", "sessionGeneration", "legacyClaimed"]
export function isRetainedMarkerKey(key: string): boolean {
  return key === interimConversionKey || key.startsWith("account:") || markerKeys.includes(key)
}

export function archiveConsent(archive: Snapshot<RetainedArchiveV5>) {
  return (archive.kind === "installed-v3" ? archive.checkpoint : archive.checkpoint.basis.checkpoint).agreed.agreement.effect.consent
}

export function selectRecords(records: Readonly<Record<string, unknown>>, keep: (key: string) => boolean): JsonObject {
  return detachAgreement(Object.fromEntries(Object.entries(records).filter(([key]) => keep(key)))) as JsonObject
}
// Absence or archived authority needs the complete inventory, including the checkpoint.
export function classifyRetainedAuthority(records: Readonly<Record<string, unknown>>): RetainedAuthorityClass {
  if (records === null || typeof records !== "object" || Array.isArray(records)) return { kind: "held" }
  if (!Object.keys(records).some(isRetainedMarkerKey)) return { kind: "none" }
  if (!object(records)) return { kind: "held" }
  const read = readRetainedCheckpoint(records[interimConversionKey])
  if (read.kind !== "authority" || read.checkpoint.handoff.kind !== "canonical") return { kind: "held" }
  return coversArchivedSource(records, read.checkpoint) ? { kind: "canonical-archive", checkpoint: read.checkpoint } : { kind: "held" }
}
export function coversArchivedSource(records: Readonly<Record<string, unknown>>, checkpoint: Snapshot<RetainedCanonicalAuthorityV5>): boolean {
  const source = archiveRetained(checkpoint.archive).source
  return same(selectRecords(records, isInterimSourceKey), source) && !LEGACY_DELETE_KEYS.some(key => Object.hasOwn(records, key) && !Object.hasOwn(source, key))
}
export function archivedKeys(checkpoint: Snapshot<RetainedCanonicalAuthorityV5>): ReadonlySet<string> {
  const source: object = archiveRetained(checkpoint.archive).source
  return new Set([...Object.keys(source), interimConversionKey])
}

export function currentAuthorityAnchor(records: JsonObject): AuthorityAnchorV5 | undefined {
  const history = readInterimInstallationHistory(records)
  if (history.kind !== "history") return
  if (history.history.kind === "present" && decodeSyncState(history.history.raw).opaqueWrite?.gate) return
  let join: AuthorityAnchorV5["join"] = { kind: "absent" }
  if (Object.hasOwn(records, pendingSyncJoinKey)) {
    const read = readSyncJoinCheckpoint(records[pendingSyncJoinKey])
    if (read.kind !== "valid" || read.checkpoint.phase !== "off" || !object(records[pendingSyncJoinKey])) return
    join = { kind: "off", raw: detachAgreement(records[pendingSyncJoinKey]) }
  }
  return { canonical: selectRecords(records, isInterimCanonicalKey), history: history.history, join }
}
export function archiveFor(checkpoint: unknown): RetainedArchiveV5 | undefined {
  const read = readRetainedCheckpoint(checkpoint)
  if (read.kind === "installation" && read.checkpoint.installation.kind === "installed") return detachAgreement({ kind: "installed-v3", checkpoint: checkpoint as InstalledRetainedV3 })
  if (read.kind === "recovery" && read.checkpoint.pending.kind === "none" && read.checkpoint.basis.checkpoint.v === 3 && read.checkpoint.basis.checkpoint.installation.kind === "installed")
    return detachAgreement({ kind: "completed-v4", checkpoint: checkpoint as CompletedRecoveryV4 })
}
