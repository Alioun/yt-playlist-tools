import type { JsonObject } from "../../shared/contracts/json"
import { parseDocumentKey, decodeDocument, decodeSetup, isPlaylistId } from "../../shared/model"
import { sameConsentValue as same, type Agreement } from "./consent-withdrawal"
import type { ConfirmedRetainedAgreementV2 } from "./interim-installation"
import { documentResolution, type RetainedRecoveryV4, type PlaylistRestoreEffect, type FilterReplacementEffect, type RecoveryStoredObject, type InstalledRetainedV3 } from "./interim-recovery-record"
import { readRetainedRecovery } from "./interim-checkpoint"
import { isJsonObject } from "../../shared/contracts/json"

function integer(raw: unknown): raw is number {
  return typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0
}
function exact(raw: JsonObject, keys: readonly string[]) {
  return Object.keys(raw).length === keys.length && keys.every(key => Object.hasOwn(raw, key))
}

export type AcceptedFilterRecord = Omit<RetainedRecoveryV4, "basis" | "pending"> & {
  readonly basis: { readonly checkpoint: ConfirmedRetainedAgreementV2; readonly history: RecoveryStoredObject }
  readonly pending: { readonly kind: "filter-replacement"; readonly effect: Omit<FilterReplacementEffect, "key"> & { readonly key: Readonly<FilterReplacementEffect["key"]> } }
} & JsonObject
export type CompletedFilterRecord = Omit<RetainedRecoveryV4, "basis" | "pending"> & { readonly basis: AcceptedFilterRecord["basis"]; readonly pending: { readonly kind: "none" } } & JsonObject
export type RetainedFilterJobIdentity = {
  readonly deviceId: string
  readonly occurrence: number
  readonly operation: { readonly kind: "retained-filter-replacement"; readonly record: AcceptedFilterRecord }
  readonly original: Agreement
}
export type RetainedFilterDescriptor = { readonly kind: "retained-filter-replacement"; readonly deviceId: string; readonly accepted: AcceptedFilterRecord }
export type RegisteredFilterWitness = { readonly descriptor: RetainedFilterDescriptor; readonly registration: { readonly kind: "registered"; readonly occurrence: number } }

type AcceptedPlaylistEffect = Omit<PlaylistRestoreEffect, "key" | "item"> & {
  readonly key: Readonly<PlaylistRestoreEffect["key"]>
  readonly item: { readonly sourceKey: "playlists"; readonly path: readonly [number] }
}
type PlaylistRecordAt<Basis extends ConfirmedRetainedAgreementV2 | InstalledRetainedV3> = Omit<RetainedRecoveryV4, "basis" | "pending"> & {
  readonly basis: { readonly checkpoint: Basis; readonly history: RecoveryStoredObject }
}
export type AcceptedPlaylistRecord =
  | (PlaylistRecordAt<ConfirmedRetainedAgreementV2> & { readonly pending: { readonly kind: "playlist-restore"; readonly effect: AcceptedPlaylistEffect } } & JsonObject)
  | (PlaylistRecordAt<InstalledRetainedV3> & {
      readonly pending: {
        readonly kind: "playlist-restore"
        readonly effect: AcceptedPlaylistEffect & { readonly scope: { readonly kind: "this-browser" }; readonly admission: { readonly kind: "off" } }
      }
    } & JsonObject)
export type CompletedPlaylistRecord = (PlaylistRecordAt<ConfirmedRetainedAgreementV2> | PlaylistRecordAt<InstalledRetainedV3>) & { readonly pending: { readonly kind: "none" } } & JsonObject
export type RetainedPlaylistJobIdentity = {
  readonly deviceId: string
  readonly occurrence: number
  readonly operation: { readonly kind: "retained-playlist-restore"; readonly record: AcceptedPlaylistRecord }
  readonly original: Agreement
}
export type RetainedPlaylistDescriptor = { readonly kind: "retained-playlist-restore"; readonly deviceId: string; readonly accepted: AcceptedPlaylistRecord }
export type RegisteredPlaylistWitness = { readonly descriptor: RetainedPlaylistDescriptor; readonly registration: { readonly kind: "registered"; readonly occurrence: number } }

export type RegisteredDocumentWitness = RegisteredFilterWitness | RegisteredPlaylistWitness

export function isAcceptedFilterRecord(raw: unknown): raw is AcceptedFilterRecord {
  if (!isJsonObject(raw)) return false
  const parsed = readRetainedRecovery(raw)
  return parsed.kind === "recovery" && parsed.checkpoint.basis.checkpoint.v === 2 && parsed.checkpoint.pending.kind === "filter-replacement" && same(raw, parsed.checkpoint)
}
function isCompletedFilterRecord(raw: unknown): raw is CompletedFilterRecord {
  if (!isJsonObject(raw)) return false
  const parsed = readRetainedRecovery(raw)
  return parsed.kind === "recovery" && parsed.checkpoint.basis.checkpoint.v === 2 && parsed.checkpoint.pending.kind === "none" && same(raw, parsed.checkpoint)
}
export function completedFilterRecord(identity: RetainedFilterJobIdentity): CompletedFilterRecord {
  const accepted = identity.operation.record
  const value = { ...accepted, resolutions: [...accepted.resolutions, documentResolution(parsedFilterKey(accepted).effect)], pending: { kind: "none" } }
  if (!isCompletedFilterRecord(value)) throw new TypeError("Invalid completed filter record")
  return value
}
export function parsedFilterKey(record: AcceptedFilterRecord) {
  const saved = record.pending.effect
  const key = parseDocumentKey(`doc:filter:${saved.key.acct}:${saved.key.playlist}`)
  if (key?.kind !== "filter" || !same(key, saved.key)) throw new TypeError("Invalid fixed filter key")
  const effect: FilterReplacementEffect = { ...saved, item: { sourceKey: saved.item.sourceKey, path: [...saved.item.path] }, key }
  return { key, effect }
}
export function parseRetainedFilterIdentity(raw: unknown): RetainedFilterJobIdentity | undefined {
  if (
    !isJsonObject(raw) ||
    !exact(raw, ["deviceId", "occurrence", "operation", "original"]) ||
    typeof raw.deviceId !== "string" ||
    !integer(raw.occurrence) ||
    !isJsonObject(raw.operation) ||
    !exact(raw.operation, ["kind", "record"]) ||
    raw.operation.kind !== "retained-filter-replacement" ||
    !isAcceptedFilterRecord(raw.operation.record)
  )
    return
  const accepted = raw.operation.record,
    basis = accepted.basis.checkpoint
  if (basis.agreement.effect.device.id !== raw.deviceId || !same(raw.original, basis.agreement.effect.consent)) return
  return { deviceId: raw.deviceId, occurrence: raw.occurrence, operation: { kind: "retained-filter-replacement", record: accepted }, original: basis.agreement.effect.consent }
}
export function isAcceptedPlaylistRecord(raw: unknown): raw is AcceptedPlaylistRecord {
  if (!isJsonObject(raw)) return false
  const parsed = readRetainedRecovery(raw)
  if (parsed.kind !== "recovery" || parsed.checkpoint.pending.kind !== "playlist-restore" || !same(raw, parsed.checkpoint)) return false
  const effect = parsed.checkpoint.pending.effect
  return parsed.checkpoint.basis.checkpoint.v === 2 || (effect.scope.kind === "this-browser" && effect.admission.kind === "off")
}
function isCompletedPlaylistRecord(raw: unknown): raw is CompletedPlaylistRecord {
  if (!isJsonObject(raw)) return false
  const parsed = readRetainedRecovery(raw)
  return parsed.kind === "recovery" && parsed.checkpoint.pending.kind === "none" && same(raw, parsed.checkpoint)
}
export function acceptingPlaylistAgreement(record: AcceptedPlaylistRecord) {
  const basis = record.basis.checkpoint
  return basis.v === 2 ? basis.agreement.effect : basis.agreed.agreement.effect
}
export function completedPlaylistRecord(identity: RetainedPlaylistJobIdentity): CompletedPlaylistRecord {
  const accepted = identity.operation.record
  const value = { ...accepted, resolutions: [...accepted.resolutions, documentResolution(parsedPlaylistKey(accepted).effect)], pending: { kind: "none" } }
  if (!isCompletedPlaylistRecord(value)) throw new TypeError("Invalid completed playlist record")
  return value
}
export function parsedPlaylistKey(record: AcceptedPlaylistRecord) {
  const saved = record.pending.effect,
    key = parseDocumentKey(`doc:setup:${saved.key.acct}`)
  const before = decodeDocument(saved.before, decodeSetup),
    after = decodeDocument(saved.after, decodeSetup)
  if (key?.kind !== "setup" || !same(key, saved.key) || before.kind !== "value" || after.kind !== "value") throw new TypeError("Invalid fixed playlist key")
  const entries = after.document.data.autoAdd,
    previous = before.document.data.autoAdd,
    appended = entries.at(-1)
  if (!appended || !isPlaylistId(appended.pl) || entries.length !== previous.length + 1 || !same(entries.slice(0, -1), previous)) throw new TypeError("Invalid fixed playlist append")
  const effect: PlaylistRestoreEffect = { ...saved, item: { sourceKey: saved.item.sourceKey, path: [...saved.item.path] }, key }
  return { key, playlist: appended.pl, effect }
}
export function parseRetainedPlaylistIdentity(raw: unknown): RetainedPlaylistJobIdentity | undefined {
  if (
    !isJsonObject(raw) ||
    !exact(raw, ["deviceId", "occurrence", "operation", "original"]) ||
    typeof raw.deviceId !== "string" ||
    !integer(raw.occurrence) ||
    !isJsonObject(raw.operation) ||
    !exact(raw.operation, ["kind", "record"]) ||
    raw.operation.kind !== "retained-playlist-restore" ||
    !isAcceptedPlaylistRecord(raw.operation.record)
  )
    return
  const accepted = raw.operation.record,
    accepting = acceptingPlaylistAgreement(accepted)
  if (accepting.device.id !== raw.deviceId || !same(raw.original, accepting.consent)) return
  return { deviceId: raw.deviceId, occurrence: raw.occurrence, operation: { kind: "retained-playlist-restore", record: accepted }, original: accepting.consent }
}
