import { isJsonValue, type JsonObject } from "../../shared/contracts/json"
import { isRecord } from "../../shared/model/codec"
import { isKey } from "../../shared/model/keys"
import { CONSENT_VERSION, STORAGE_SCHEMA_VERSION } from "../../shared/model/documents"
import { decodeDevice } from "../../shared/model/decodeDevice"
import type { Device } from "../../shared/model/types"
import { isShortcutId, parseDocumentKey } from "../../shared/model/validation"
import type { Snapshot } from "../../shared/model/settings-view"
import type { StartupHost } from "./legacy-execution"
import { planInterimConversion, type HistoricalFact, type InterimConversionContext, type InterimConversionInput, type InterimConversionPlan } from "./interim-conversion"
import { sameSyncJson } from "./sync-write-admission"

export const interimConversionKey = "interimConversion"
const markers = ["savedAccountKeys", "sessionConsent", "sessionGeneration", "legacyClaimed"]
const globals = [
  "playlists",
  "addToPlaylistID",
  "watchLaterShortcut",
  "requiredWatchPercentage",
  "toastEnabled",
  "channelFilters",
  "channelLabels",
  "cachedPlaylists",
  "preventDuplicates",
  "queueButtonEnabled",
  "cardContextMenu"
]
export function isInterimSourceKey(key: string): boolean {
  return key.startsWith("account:") || markers.includes(key) || globals.includes(key)
}
export function isInterimCanonicalKey(key: string): boolean {
  return ["schema", "device", "unclaimed"].includes(key) || key.startsWith("doc:") || key.startsWith("cache:")
}
export function hasInterimEvidence(source: Readonly<Record<string, unknown>>): boolean {
  return Object.keys(source).some(key => key.startsWith("account:") || markers.includes(key))
}

export type InterimPersistenceSnapshot = {
  readonly source: Readonly<Record<string, unknown>>
  readonly canonical: Readonly<Record<string, unknown>>
  readonly checkpoint: { readonly kind: "absent" } | { readonly kind: "present"; readonly value: unknown }
  readonly historicalAuthorization: HistoricalFact
  readonly priorCredentialPresence: HistoricalFact
}
export type StoreStartupHost = StartupHost & { readInterimSnapshot(): Promise<InterimPersistenceSnapshot> }
export type RetainedOutcome = Extract<InterimConversionPlan, { kind: "blocked" | "inactive-proposal" }>
export type RetainedInterim = {
  readonly v: 1
  readonly kind: "retained-interim"
  readonly source: JsonObject
  readonly canonical: JsonObject
  readonly historicalAuthorization: HistoricalFact
  readonly priorCredentialPresence: HistoricalFact
  readonly context: InterimConversionContext
  readonly outcome: RetainedOutcome
  readonly recovery: "available" | "unavailable"
}
export type RetainedInterimRead =
  | { readonly kind: "absent" }
  | { readonly kind: "valid"; readonly checkpoint: Snapshot<RetainedInterim> }
  | { readonly kind: "invalid" }
  | { readonly kind: "newer-version"; readonly version: number }

export type RetainedAgreementEffect = {
  readonly consent: NonNullable<Device["consent"]>
  readonly device: JsonObject
}
export type RetainedAgreementV2 = {
  readonly v: 2
  readonly kind: "retained-interim"
  readonly retained: RetainedInterim
  readonly agreement: { readonly kind: "accepted"; readonly effect: RetainedAgreementEffect } | { readonly kind: "confirmed"; readonly effect: RetainedAgreementEffect }
}
export type AcceptedRetainedAgreementV2 = Omit<RetainedAgreementV2, "agreement"> & {
  readonly agreement: { readonly kind: "accepted"; readonly effect: RetainedAgreementEffect }
}

function same(left: unknown, right: unknown): boolean {
  return isJsonValue(left) && isJsonValue(right) && sameSyncJson(left, right)
}
export function dataRecord(raw: unknown): raw is Record<string, unknown> {
  return (
    isRecord(raw) &&
    Reflect.ownKeys(raw).every(key => {
      const d = Object.getOwnPropertyDescriptor(raw, key)
      return typeof key === "string" && d && "value" in d && d.enumerable
    })
  )
}
export function jsonObject(raw: unknown): raw is JsonObject {
  return dataRecord(raw) && isJsonValue(raw)
}
export function fact(raw: unknown): raw is HistoricalFact {
  return dataRecord(raw) && ((raw.kind === "unknown" && Object.keys(raw).length === 1) || (raw.kind === "known" && Object.keys(raw).length === 2 && typeof raw.value === "boolean"))
}
export function conversionContext(raw: unknown): raw is InterimConversionContext {
  if (!jsonObject(raw) || Object.keys(raw).some(key => !["deviceId", "at", "platform", "commands", "interimShortcutId", "documentGenerations"].includes(key))) return false
  if (typeof raw.deviceId !== "string" || raw.deviceId.trim() === "" || typeof raw.at !== "number" || !Number.isSafeInteger(raw.at) || raw.at < 0 || !isShortcutId(raw.interimShortcutId)) return false
  if (
    !dataRecord(raw.platform) ||
    Object.keys(raw.platform).some(key => !["browser", "os"].includes(key)) ||
    !["chrome", "firefox"].includes(String(raw.platform.browser)) ||
    !["macos", "windows", "linux"].includes(String(raw.platform.os))
  )
    return false
  if (
    !Array.isArray(raw.commands) ||
    !raw.commands.every(
      command =>
        dataRecord(command) && Object.keys(command).every(key => ["key", "command"].includes(key)) && isKey(command.key) && typeof command.command === "string" && command.command.trim() !== ""
    )
  )
    return false
  return dataRecord(raw.documentGenerations) && Object.entries(raw.documentGenerations).every(([key, gen]) => parseDocumentKey(key) && typeof gen === "string" && gen.trim() !== "")
}
export function copy<T>(value: T): T {
  // Callers validate JSON before copying, so no serialization hook can run.
  if (value === null || typeof value !== "object") return value
  const result = Array.isArray(value) ? value.map(child => copy(child)) : Object.fromEntries(Object.entries(value).map(([key, child]) => [key, copy(child)]))
  return result as T
}
export function frozen<T>(value: T): Snapshot<T> {
  const cloned = copy(value)
  const pending: unknown[] = [cloned]
  while (pending.length) {
    const next = pending.pop()
    if (next === null || typeof next !== "object") continue
    pending.push(...Object.values(next))
    Object.freeze(next)
  }
  return cloned as Snapshot<T>
}
export function inputFor(saved: Pick<RetainedInterim, "source" | "canonical" | "historicalAuthorization" | "priorCredentialPresence">): InterimConversionInput {
  return {
    schema: saved.canonical.schema,
    source: {
      accountBodies: Object.fromEntries(Object.entries(saved.source).filter(([key]) => key.startsWith("account:"))),
      ...Object.fromEntries(markers.filter(key => Object.hasOwn(saved.source, key)).map(key => [key, saved.source[key]])),
      globals: Object.fromEntries(Object.entries(saved.source).filter(([key]) => globals.includes(key)))
    },
    canonical: {
      documents: Object.fromEntries(Object.entries(saved.canonical).filter(([key]) => key.startsWith("doc:"))),
      caches: Object.fromEntries(Object.entries(saved.canonical).filter(([key]) => key.startsWith("cache:"))),
      device: saved.canonical.device,
      unclaimed: saved.canonical.unclaimed
    },
    historicalAuthorization: saved.historicalAuthorization,
    priorCredentialPresence: saved.priorCredentialPresence
  }
}
function selected(source: JsonObject, canonical: JsonObject): boolean {
  return Object.keys(source).every(isInterimSourceKey) && hasInterimEvidence(source) && Object.keys(canonical).every(isInterimCanonicalKey)
}
export function readRetainedInterim(raw: unknown): RetainedInterimRead {
  if (raw === undefined) return { kind: "absent" }
  if (!isRecord(raw)) return { kind: "invalid" }
  const version = Object.getOwnPropertyDescriptor(raw, "v")?.value
  if (typeof version === "number" && Number.isSafeInteger(version) && version > 1) return { kind: "newer-version", version }
  if (!dataRecord(raw)) return { kind: "invalid" }
  if (
    !jsonObject(raw) ||
    raw.v !== 1 ||
    raw.kind !== "retained-interim" ||
    !jsonObject(raw.source) ||
    !jsonObject(raw.canonical) ||
    !selected(raw.source, raw.canonical) ||
    !fact(raw.historicalAuthorization) ||
    !fact(raw.priorCredentialPresence) ||
    !conversionContext(raw.context)
  )
    return { kind: "invalid" }
  const base = { source: raw.source, canonical: raw.canonical, historicalAuthorization: raw.historicalAuthorization, priorCredentialPresence: raw.priorCredentialPresence }
  const outcome = planInterimConversion(inputFor(base), raw.context)
  if (outcome.kind !== "blocked" && outcome.kind !== "inactive-proposal") return { kind: "invalid" }
  const recovery = outcome.reviewFacts.conversionShortcut.kind === "validated-context" ? "available" : "unavailable"
  if (!isJsonValue(outcome) || !same(outcome, raw.outcome) || raw.recovery !== recovery) return { kind: "invalid" }
  // Full current-converter equality above validates the stored outcome, including reviewFacts.
  const context: InterimConversionContext = raw.context
  const checkpoint: RetainedInterim = { ...raw, ...base, v: 1, kind: "retained-interim", context, outcome, recovery }
  return { kind: "valid", checkpoint: frozen(checkpoint) }
}
export function retainedAgreementDevice(retained: Snapshot<RetainedInterim>, consent: NonNullable<Device["consent"]>): JsonObject | undefined {
  if (Object.hasOwn(retained.canonical, "schema") && Object.getOwnPropertyDescriptor(retained.canonical, "schema")?.value !== STORAGE_SCHEMA_VERSION) return
  if (consent.v !== CONSENT_VERSION || !Number.isSafeInteger(consent.at) || consent.at < 0) return
  if (!Object.hasOwn(retained.canonical, "device")) return { id: retained.context.deviceId, consent: { ...consent }, syncOn: false }
  const raw: unknown = Object.getOwnPropertyDescriptor(retained.canonical, "device")?.value
  if (!jsonObject(raw) || !["id", "consent", "syncOn"].every(key => Object.hasOwn(raw, key))) return
  try {
    const device = decodeDevice(raw)
    if (device.consent && device.consent.v > CONSENT_VERSION) return
    return { ...copy(raw), consent: { ...consent } }
  } catch {
    return
  }
}
