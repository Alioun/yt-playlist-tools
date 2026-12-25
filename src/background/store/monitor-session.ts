import { isBreakageSignal, type BreakageSignal, type DiagnosticVocabulary, type WatchId } from "../../shared/contracts/diagnostics"
import { objectShape } from "../../shared/contracts/object-shape"
import { isJsonValue, type JsonObject, type JsonValue } from "../../shared/contracts/json"
import { isSite, isJobId, isFeatureId, type Site, type JobId, type FeatureId } from "../../shared/contracts/vocabulary"
import { anchors, type AnchorId } from "../../shared/features/registry"
import { MONITOR_TIMEOUTS, MONITOR_NO_EFFECTS, MONITOR_CANNOT_MEASURE, MONITOR_SIGNALS } from "../monitor/thresholds"
import { isNatural } from "../../shared/model/codec"

export type MonitorInstance = string & { readonly __brand: "MonitorInstance" }
export function isMonitorInstance(value: unknown): value is MonitorInstance {
  return typeof value === "string" && /^[a-f0-9]{16}$/.test(value)
}
export type GatherDestination = "player" | "queue" | "playlist"
export type SignalEvidence =
  | { readonly kind: "job"; readonly online: boolean; readonly otherRequestsAnswer: boolean }
  | { readonly kind: "anchor"; readonly anchor: AnchorId }
  | { readonly kind: "gather"; readonly destination: GatherDestination }
  | { readonly kind: "checks"; readonly pickerBlocked?: true }
  | { readonly kind: "playback" | "diagnostic" }
export type MonitorOperation = { readonly instance: MonitorInstance; readonly sequence: number; readonly tabId: number; readonly site: Site } & (
  | { readonly kind: "signal"; readonly signal: BreakageSignal; readonly evidence: SignalEvidence }
  | { readonly kind: "success"; readonly job: JobId; readonly at?: number }
  | { readonly kind: "interrupted"; readonly job: JobId }
  | { readonly kind: "measured" }
  | { readonly kind: "reload-passed"; readonly at: number }
  | { readonly kind: "item-read"; readonly at: number }
  | { readonly kind: "anchor-present"; readonly anchor: AnchorId; readonly at: number }
  | { readonly kind: "command-present"; readonly watchId: WatchId; readonly at: number }
)
export type MonitorRecord = {
  readonly tabId: number
  readonly signal: BreakageSignal
  readonly evidence: SignalEvidence
  readonly active: boolean
  readonly cleared?: true
}
export type MonitorCounter = {
  readonly tabId: number
  readonly site: Site
  readonly job: JobId | null
  readonly feature: FeatureId | null
  readonly destination: GatherDestination | null
  readonly timeouts: number
  readonly noEffects: number
  readonly cannotMeasure: number
}
type Passed = { readonly tabId: number; readonly site: Site; readonly job: JobId | null; readonly at?: number; readonly anchor?: AnchorId; readonly watchId?: WatchId }
export type MonitorJournal = {
  readonly signals: readonly MonitorRecord[]
  readonly counters: readonly MonitorCounter[]
  readonly seen: Readonly<Record<string, number>>
  readonly passed: readonly Passed[]
}
export const emptyMonitorJournal: MonitorJournal = { signals: [], counters: [], seen: {}, passed: [] }
const destination = (value: unknown): value is GatherDestination => value === "player" || value === "queue" || value === "playlist"
const anchor = (value: unknown): value is AnchorId => typeof value === "string" && Object.hasOwn(anchors, value)
export function isSignalEvidence(value: unknown): value is SignalEvidence {
  return (
    objectShape(value, { kind: v => v === "job", online: v => typeof v === "boolean", otherRequestsAnswer: v => typeof v === "boolean" }) ||
    objectShape(value, { kind: v => v === "anchor", anchor }) ||
    objectShape(value, { kind: v => v === "gather", destination }) ||
    objectShape(value, { kind: v => v === "checks" }, { pickerBlocked: v => v === true }) ||
    objectShape(value, { kind: v => v === "playback" || v === "diagnostic" })
  )
}
export function isMonitorOperation(value: unknown, vocabulary: DiagnosticVocabulary): value is MonitorOperation {
  const common = { instance: isMonitorInstance, sequence: (v: unknown) => isNatural(v) && v > 0, tabId: isNatural, site: isSite }
  if (objectShape(value, { ...common, kind: v => v === "signal", signal: v => isBreakageSignal(v, vocabulary), evidence: isSignalEvidence })) {
    return (
      isSite(value.site) &&
      isBreakageSignal(value.signal, vocabulary) &&
      value.signal.site === value.site &&
      isSignalEvidence(value.evidence) &&
      (value.evidence.kind !== "anchor" || anchors[value.evidence.anchor].site === value.site)
    )
  }
  return (
    objectShape(value, { ...common, kind: v => v === "success", job: isJobId }, { at: isNatural }) ||
    objectShape(value, { ...common, kind: v => v === "interrupted", job: isJobId }) ||
    objectShape(value, { ...common, kind: v => v === "measured" }) ||
    objectShape(value, { ...common, kind: v => v === "reload-passed" || v === "item-read", at: isNatural }) ||
    objectShape(value, { ...common, kind: v => v === "anchor-present", anchor, at: isNatural }) ||
    objectShape(value, { ...common, kind: v => v === "command-present", watchId: v => vocabulary.watchIds.some(id => v === id), at: isNatural })
  )
}
export function parseMonitorJournal(value: unknown, vocabulary: DiagnosticVocabulary): MonitorJournal | undefined {
  if (value === undefined) return structuredClone(emptyMonitorJournal)
  const counter = (v: unknown): v is MonitorCounter =>
    objectShape(v, {
      tabId: isNatural,
      site: isSite,
      job: v => v === null || isJobId(v),
      feature: v => v === null || isFeatureId(v),
      destination: v => v === null || destination(v),
      timeouts: v => isNatural(v) && v <= MONITOR_TIMEOUTS,
      noEffects: v => isNatural(v) && v <= MONITOR_NO_EFFECTS,
      cannotMeasure: v => isNatural(v) && v <= MONITOR_CANNOT_MEASURE
    })
  const pass = (row: unknown): row is Passed =>
    objectShape(row, { tabId: isNatural, site: isSite, job: v => v === null || isJobId(v) }, { at: isNatural, anchor, watchId: v => vocabulary.watchIds.some(id => v === id) })
  const record = (v: unknown): v is MonitorRecord =>
    objectShape(
      v,
      {
        tabId: isNatural,
        signal: v => isBreakageSignal(v, vocabulary),
        evidence: isSignalEvidence,
        active: v => typeof v === "boolean"
      },
      { cleared: v => v === true }
    )
  if (
    !objectShape(value, {
      signals: v => Array.isArray(v) && v.length <= MONITOR_SIGNALS && v.every(record),
      counters: v => Array.isArray(v) && v.length <= MONITOR_SIGNALS && v.every(counter),
      passed: v => Array.isArray(v) && v.length <= MONITOR_SIGNALS && v.every(pass),
      seen: v =>
        v !== null && typeof v === "object" && !Array.isArray(v) && Object.entries(v).length <= MONITOR_SIGNALS && Object.entries(v).every(([key, count]) => isMonitorInstance(key) && isNatural(count))
    }) ||
    !Array.isArray(value.signals) ||
    !value.signals.every(record) ||
    !Array.isArray(value.counters) ||
    !value.counters.every(counter)
  )
    return
  const seen: Record<string, number> = {}
  if (value.seen === null || typeof value.seen !== "object") return
  for (const [key, count] of Object.entries(value.seen)) {
    if (!isMonitorInstance(key) || !isNatural(count)) return
    seen[key] = count
  }
  const passed = value.passed
  if (!Array.isArray(passed) || !passed.every(pass)) return
  return structuredClone({ signals: value.signals, counters: value.counters, seen, passed })
}
export function monitorJson(journal: MonitorJournal): JsonObject {
  const value: unknown = structuredClone(journal)
  if (!isJsonValue(value) || value === null || typeof value !== "object" || Array.isArray(value)) throw Error("Invalid Monitor journal")
  return value
}
// A field can be present without proving the account or returning usable playlist checks.
export function missingCommand(signal: BreakageSignal): WatchId | null {
  if (signal.kind !== "missing" || signal.job === "account" || signal.job === "membership" || signal.watchId?.startsWith("read.")) return null
  return signal.watchId
}
export function diagnosticOnly(signal: BreakageSignal): boolean {
  return (
    signal.kind === "cosmetic" ||
    signal.kind === "fell-back" ||
    signal.kind === "resolver-ambiguous" ||
    signal.kind === "item-unrecognised" ||
    signal.job === "itemInfo" ||
    signal.watchId === "read.target.data" ||
    signal.watchId === "read.target.context"
  )
}
export function monitorSignalKey(row: Pick<MonitorRecord, "tabId" | "signal" | "evidence">): string {
  const s = row.signal
  return JSON.stringify([
    row.tabId,
    s.site,
    s.feature,
    s.job,
    s.route,
    s.kind,
    s.watchId,
    s.pageType,
    s.clientVersion,
    s.shape,
    row.evidence.kind === "anchor" ? row.evidence.anchor : row.evidence.kind === "gather" ? row.evidence.destination : null
  ])
}
export function applyMonitorOperation(journal: MonitorJournal, operation: MonitorOperation): MonitorJournal {
  if ((journal.seen[operation.instance] ?? 0) >= operation.sequence) return structuredClone(journal)
  if (!Object.hasOwn(journal.seen, operation.instance) && Object.keys(journal.seen).length >= MONITOR_SIGNALS) throw Error("Monitor instance admission exhausted")
  let signals = [...journal.signals],
    counters = [...journal.counters],
    passed = [...journal.passed]
  const inTab = (row: { tabId: number; site: Site }) => row.tabId === operation.tabId && row.site === operation.site
  const seen = { ...journal.seen, [operation.instance]: operation.sequence }
  const sameTab = (row: MonitorRecord) => row.tabId === operation.tabId && row.signal.site === operation.site
  const page = (row: Passed) => row.job === null && !row.anchor && !row.watchId
  const at = operation.kind === "signal" ? operation.signal.lastSeen : "at" in operation ? operation.at : undefined
  const job = operation.kind === "signal" ? operation.signal.job : operation.kind === "success" ? operation.job : null
  const stale =
    at !== undefined &&
    passed.some(
      row =>
        inTab(row) &&
        row.at !== undefined &&
        row.at > at &&
        (page(row) ||
          (job !== null && row.job === job) ||
          (operation.kind === "signal" && ((operation.evidence.kind === "anchor" && row.anchor === operation.evidence.anchor) || (row.watchId && row.watchId === missingCommand(operation.signal)))))
    )
  if (stale) return { ...journal, seen }
  const recovered = operation.kind === "success" || (operation.kind === "signal" && operation.signal.kind === "fell-back")
  if (recovered && job !== null && at !== undefined && signals.some(row => sameTab(row) && row.signal.job === job && !diagnosticOnly(row.signal) && row.signal.lastSeen > at))
    return { ...journal, seen }

  function remember(key: Pick<Passed, "job" | "anchor" | "watchId">) {
    passed = passed.filter(row => !inTab(row) || row.job !== key.job || row.anchor !== key.anchor || row.watchId !== key.watchId)
    passed.push({ tabId: operation.tabId, site: operation.site, ...key, ...(at === undefined ? {} : { at }) })
    passed = passed.slice(-MONITOR_SIGNALS)
  }
  if (recovered && job !== null) {
    remember({ job })
    signals = signals.map(row => (sameTab(row) && row.signal.job === job ? { ...row, active: false, cleared: true } : row))
    counters = counters.filter(row => !inTab(row) || row.job !== job)
  }
  if (operation.kind !== "signal") {
    if (operation.kind === "reload-passed") remember({ job: null })
    if (operation.kind === "anchor-present") remember({ job: null, anchor: operation.anchor })
    if (operation.kind === "command-present") remember({ job: null, watchId: operation.watchId })
    signals = signals.map(row => {
      if (!sameTab(row) || (at !== undefined && row.signal.lastSeen > at)) return row
      if (
        (operation.kind === "item-read" && row.signal.kind === "item-unrecognised") ||
        (operation.kind === "reload-passed" && (row.evidence.kind === "anchor" || row.signal.kind === "item-unrecognised")) ||
        (operation.kind === "anchor-present" && row.evidence.kind === "anchor" && row.evidence.anchor === operation.anchor) ||
        (operation.kind === "command-present" && missingCommand(row.signal) === operation.watchId) ||
        (operation.kind === "measured" && row.signal.kind === "cannot-measure")
      )
        return { ...row, active: false, cleared: true }
      return row
    })
    counters = counters.filter(row => !inTab(row) || !((operation.kind === "interrupted" && row.job === operation.job) || (operation.kind === "measured" && row.feature === "auto-add")))
  } else {
    const { signal, evidence } = operation
    const diagnostic = diagnosticOnly(signal)
    if (!diagnostic && job !== null) passed = passed.filter(row => !inTab(row) || row.job !== job)
    const target = {
      tabId: operation.tabId,
      site: operation.site,
      job: signal.kind === "cannot-measure" ? null : signal.job,
      feature: signal.job !== null && signal.kind !== "cannot-measure" ? null : signal.feature,
      destination: evidence.kind === "gather" ? evidence.destination : null
    }
    const index = counters.findIndex(
      row => row.tabId === target.tabId && row.site === target.site && row.job === target.job && row.feature === target.feature && row.destination === target.destination
    )
    const previous = counters[index] ?? { ...target, timeouts: 0, noEffects: 0, cannotMeasure: 0 }
    const next: MonitorCounter = {
      ...target,
      timeouts: signal.kind === "timeout" && evidence.kind === "job" && evidence.online && evidence.otherRequestsAnswer ? Math.min(MONITOR_TIMEOUTS, previous.timeouts + signal.count) : 0,
      noEffects: signal.kind === "no-effect" ? Math.min(MONITOR_NO_EFFECTS, previous.noEffects + signal.count) : 0,
      cannotMeasure: signal.kind === "cannot-measure" ? Math.min(MONITOR_CANNOT_MEASURE, previous.cannotMeasure + signal.count) : previous.cannotMeasure
    }
    if (!diagnostic) {
      if (index < 0) counters.push(next)
      else counters[index] = next
    }
    const active = !diagnostic && (signal.kind !== "timeout" || next.timeouts >= MONITOR_TIMEOUTS) && (signal.kind !== "no-effect" || next.noEffects >= MONITOR_NO_EFFECTS)
    const row: MonitorRecord = { tabId: operation.tabId, signal: structuredClone(signal), evidence: structuredClone(evidence), active }
    const key = monitorSignalKey(row),
      old = signals.find(item => monitorSignalKey(item) === key)
    if (old) signals = signals.filter(item => monitorSignalKey(item) !== key)
    signals.push(
      old
        ? {
            ...row,
            active: row.active || old.active,
            signal: { ...signal, count: old.signal.count + signal.count, firstSeen: Math.min(old.signal.firstSeen, signal.firstSeen), lastSeen: Math.max(old.signal.lastSeen, signal.lastSeen) }
          }
        : row
    )
  }
  const seenEntries = Object.entries(seen)
  return { signals: signals.sort((a, b) => a.signal.firstSeen - b.signal.firstSeen).slice(-MONITOR_SIGNALS), counters: counters.slice(-MONITOR_SIGNALS), seen: Object.fromEntries(seenEntries), passed }
}
export function readMonitorBucket(bucket: JsonObject, vocabulary: DiagnosticVocabulary): MonitorJournal | undefined {
  return parseMonitorJournal(bucket.monitor, vocabulary)
}
export function isMonitorWriteTime(value: JsonValue | undefined): value is number | undefined {
  return value === undefined || isNatural(value)
}
