import { type JsonObject, isJsonObject, copyJson, exactKeys } from "../../shared/contracts/json"
import { type SyncDocumentRecord, sameJson } from "./sync-write-admission"
import {
  DOCUMENT_VERSION,
  decodeDevice,
  decodeDocument,
  decodeFilter,
  decodeSetup,
  decodeSettings,
  decodeSyncState,
  documentKey,
  parseDocumentKey,
  type AccountKey,
  type DocumentKey,
  type Filter
} from "../../shared/model"
import type { Snapshot } from "../../shared/model/settings-view"
import { deriveInterimInstallationEffect, type ConfirmedRetainedAgreementV2, type RetainedInstallationV3, type RetainedInstallationHistory } from "./interim-installation"
import type { RetainedInterim, RetainedAgreementV2, InterimPersistenceSnapshot } from "./interim-persistence"
import type { InterimConversionPlan } from "./interim-conversion"
import { openInterimRecoveryReview, type RecoveryItemId, type RecoveryItem, type RecoveryObservation } from "./interim-recovery-review"
import { prepareFirstEditHistory, readFirstEditProvenance } from "./first-edit-provenance"
import { prepareDocumentBody } from "./write-preparation"
import { readSyncDocument } from "./sync-codec"

export type RecoveryScope = { readonly kind: "this-browser" } | { readonly kind: "syncing-browsers"; readonly joined: string }
export type RecoveryUnavailable = {
  readonly kind: "unavailable"
  readonly reason:
    | "consent-held"
    | "startup"
    | "newer-layout"
    | "newer-version"
    | "disposed"
    | "stale"
    | "retention"
    | "recovery-host"
    | "consent"
    | "authority"
    | "ownership"
    | "inventory"
    | "unsupported-item"
    | "destination"
    | "already-present"
    | "pending-agreement"
    | "pending-installation"
    | "pending-removal"
    | "pending-join"
    | "pending-recovery"
    | "sync-writer-required"
    | "admission-debt"
}

export type InstalledRetainedV3 = Omit<RetainedInstallationV3, "installation"> & {
  readonly installation: Extract<RetainedInstallationV3["installation"], { kind: "installed" }>
}
export type RecoveryStoredObject = { readonly kind: "absent" } | { readonly kind: "present"; readonly raw: JsonObject }
export type RecoveryLocator = Pick<RecoveryItemId, "sourceKey" | "path">
export type RecoveryFilterKey = Extract<DocumentKey, { kind: "filter" }>
export type RecoveryAdmission = { readonly kind: "off" } | { readonly kind: "synced"; readonly joined: string; readonly requiredRepairs: readonly SyncDocumentRecord[] }
export type FilterReplacementEffect = {
  readonly kind: "filter-replacement"
  readonly item: RecoveryLocator
  readonly key: RecoveryFilterKey
  readonly parent: JsonObject
  readonly before: JsonObject
  readonly after: JsonObject
  readonly history: { readonly before: RecoveryStoredObject; readonly after: RecoveryStoredObject }
  readonly scope: RecoveryScope
  readonly admission: RecoveryAdmission
}
export type FilterReplacementResolution = { readonly kind: "filter-replaced"; readonly effect: FilterReplacementEffect }
export type RecoveryDiscardResolution = { readonly kind: "discarded"; readonly item: RecoveryLocator }
export type RecoverySetupKey = Extract<DocumentKey, { kind: "setup" }>
export type PlaylistRestoreEffect = {
  readonly kind: "playlist-restore"
  readonly item: RecoveryLocator
  readonly key: RecoverySetupKey
  readonly before: JsonObject
  readonly after: JsonObject
  readonly history: { readonly before: RecoveryStoredObject; readonly after: RecoveryStoredObject }
  readonly scope: RecoveryScope
  readonly admission: RecoveryAdmission
}
export type RecoveryDocumentEffect = FilterReplacementEffect | PlaylistRestoreEffect
export type PlaylistRestoreResolution = { readonly kind: "playlist-restored"; readonly effect: PlaylistRestoreEffect }
export type RecoveryResolution = FilterReplacementResolution | PlaylistRestoreResolution | RecoveryDiscardResolution
export type RecoveryPending =
  | { readonly kind: "none" }
  | { readonly kind: "filter-replacement"; readonly effect: FilterReplacementEffect }
  | { readonly kind: "playlist-restore"; readonly effect: PlaylistRestoreEffect }
export function documentResolution(effect: RecoveryDocumentEffect): FilterReplacementResolution | PlaylistRestoreResolution {
  switch (effect.kind) {
    case "filter-replacement":
      return { kind: "filter-replaced", effect }
    case "playlist-restore":
      return { kind: "playlist-restored", effect }
    default: {
      const exhaustive: never = effect
      return exhaustive
    }
  }
}
export function documentPending(effect: RecoveryDocumentEffect): Exclude<RecoveryPending, { kind: "none" }> {
  switch (effect.kind) {
    case "filter-replacement":
      return { kind: "filter-replacement", effect }
    case "playlist-restore":
      return { kind: "playlist-restore", effect }
    default: {
      const exhaustive: never = effect
      return exhaustive
    }
  }
}
export type RetainedRecoveryV4 = {
  readonly v: 4
  readonly kind: "retained-interim"
  readonly basis: { readonly checkpoint: ConfirmedRetainedAgreementV2 | InstalledRetainedV3; readonly history: RecoveryStoredObject }
  readonly resolutions: readonly RecoveryResolution[]
  readonly pending: RecoveryPending
}
export function completeObject(raw: unknown): JsonObject {
  if (!isJsonObject(raw)) throw new TypeError("Expected complete JSON object")
  return copyJson(raw)
}
export function recoveryObject(raw: unknown): JsonObject {
  if (!isJsonObject(raw)) throw new TypeError("Recovery requires a JSON object")
  return copyJson(raw)
}
export function unavailable(reason: RecoveryUnavailable["reason"]): RecoveryUnavailable {
  return { kind: "unavailable", reason }
}
export function recoveryRetained(checkpoint: Snapshot<RetainedInterim | RetainedAgreementV2 | RetainedInstallationV3 | RetainedRecoveryV4 | RetainedCanonicalAuthorityV5>): Snapshot<RetainedInterim> {
  switch (checkpoint.v) {
    case 1:
      return checkpoint
    case 2:
      return checkpoint.retained
    case 3:
      return checkpoint.agreed.retained
    case 4:
      return recoveryRetained(checkpoint.basis.checkpoint)
    case 5:
      return archiveRetained(checkpoint.archive)
  }
}
export function recoveryHistory(records: JsonObject): RecoveryStoredObject | undefined {
  if (!Object.hasOwn(records, "sync")) return { kind: "absent" }
  const raw = records.sync
  if (!isJsonObject(raw) || readFirstEditProvenance({ kind: "present", raw }).kind === "invalid") return
  try {
    decodeSyncState(raw)
  } catch {
    return
  }
  return { kind: "present", raw: copyJson(raw) }
}
export function stored(raw: unknown): RecoveryStoredObject | undefined {
  if (!isJsonObject(raw)) return
  if (raw.kind === "absent" && exactKeys(raw, ["kind"])) return { kind: "absent" }
  if (raw.kind === "present" && exactKeys(raw, ["kind", "raw"]) && isJsonObject(raw.raw)) return recoveryHistory({ sync: raw.raw })
}
export function effectKey(key: Snapshot<RecoveryFilterKey | RecoverySetupKey>): RecoveryFilterKey | RecoverySetupKey {
  const parsed = parseDocumentKey(key.kind === "setup" ? `doc:setup:${String(key.acct)}` : `doc:filter:${String(key.acct)}:${String(key.playlist)}`)
  if (parsed?.kind !== "filter" && parsed?.kind !== "setup") throw new TypeError("Recovery requires a document key")
  return parsed
}
export function observation(original: Snapshot<RetainedInterim>, canonical: JsonObject, captureId: string): RecoveryObservation {
  // readRetainedInterim proved this outcome equal to the current converter output. Snapshot typing only erases string brands.
  const conversion = original.outcome as unknown as InterimConversionPlan
  return {
    captureId,
    schema: canonical.schema,
    conversion,
    canonical: {
      documents: Object.fromEntries(Object.entries(canonical).filter(([name]) => name.startsWith("doc:"))),
      caches: Object.fromEntries(Object.entries(canonical).filter(([name]) => name.startsWith("cache:"))),
      device: canonical.device,
      unclaimed: canonical.unclaimed
    }
  }
}
type AccountFilter = Extract<RecoveryItem, { kind: "filter" }> & {
  readonly source: { readonly kind: "account-body"; readonly account: AccountKey }
  readonly destination: Extract<Extract<RecoveryItem, { kind: "filter" }>["destination"], { kind: "account-filter" }>
}
export function recoveryLocatorIdentity(item: RecoveryLocator): string {
  return JSON.stringify([item.sourceKey, item.path])
}
type ResolutionOccurrence = RecoveryDiscardResolution | { readonly kind: "filter-replaced" | "playlist-restored"; readonly effect: { readonly item: RecoveryLocator } }
export function resolutionItem(resolution: ResolutionOccurrence): RecoveryLocator {
  return copyJson(resolution.kind === "discarded" ? resolution.item : resolution.effect.item)
}
export function selectedOccurrence(original: Snapshot<RetainedInterim>, canonical: JsonObject, item: RecoveryLocator): RecoveryItem | undefined {
  const current = observation(original, canonical, "validated-occurrence"),
    read = openInterimRecoveryReview(current).read(current)
  if (read.kind !== "review") return
  const row = read.view.items.find(row => sameJson({ sourceKey: row.id.sourceKey, path: row.id.path }, item))
  const source: unknown = original.source
  if (!row || !isJsonObject(source) || !Object.hasOwn(source, item.sourceKey)) return
  let raw: unknown = source[item.sourceKey]
  for (const part of item.path) {
    if (Array.isArray(raw)) {
      if (typeof part !== "number" || !Number.isSafeInteger(part) || part < 0 || !Object.hasOwn(raw, part)) return
      raw = raw[part]
    } else {
      if (!isJsonObject(raw) || typeof part !== "string" || !Object.hasOwn(raw, part)) return
      raw = raw[part]
    }
  }
  if (row.kind === "filter") {
    if (
      !isJsonObject(raw) ||
      raw.mode !== row.facts.mode ||
      raw.enabled !== row.facts.on ||
      !sameJson(
        raw.channels,
        row.facts.channels.map(channel => channel[0])
      )
    )
      return
  } else if (raw !== row.facts.playlist) return
  return row
}
export function validateDiscardResolution(raw: unknown, original: Snapshot<RetainedInterim>, canonical: JsonObject): RecoveryDiscardResolution | undefined {
  if (
    !isJsonObject(raw) ||
    !exactKeys(raw, ["kind", "item"]) ||
    raw.kind !== "discarded" ||
    !isJsonObject(raw.item) ||
    !exactKeys(raw.item, ["sourceKey", "path"]) ||
    typeof raw.item.sourceKey !== "string" ||
    !Array.isArray(raw.item.path) ||
    !raw.item.path.every(part => typeof part === "string" || (typeof part === "number" && Number.isSafeInteger(part) && part >= 0))
  )
    return
  const item: RecoveryLocator = { sourceKey: raw.item.sourceKey, path: raw.item.path as (string | number)[] }
  return selectedOccurrence(original, canonical, item) ? { kind: "discarded", item } : undefined
}
export function selectedFilter(original: Snapshot<RetainedInterim>, canonical: JsonObject, item: RecoveryLocator): AccountFilter | undefined {
  const current = observation(original, canonical, "validated-occurrence"),
    read = openInterimRecoveryReview(current).read(current)
  if (read.kind !== "review") return
  const row = read.view.items.find(row => sameJson({ sourceKey: row.id.sourceKey, path: row.id.path }, item))
  if (
    row?.kind !== "filter" ||
    row.source.kind !== "account-body" ||
    row.destination.kind !== "account-filter" ||
    row.source.account !== row.destination.account ||
    row.id.sourceKey !== `account:${row.source.account}` ||
    !sameJson(row.id.path, ["filters", row.facts.playlist]) ||
    row.destination.path !== `doc:filter:${row.source.account}:${row.facts.playlist}` ||
    row.destination.parentPath !== `doc:setup:${row.source.account}`
  )
    return
  return { ...row, source: row.source, destination: row.destination }
}
function known(filter: Snapshot<Filter>): Filter {
  return {
    mode: filter.mode,
    on: filter.on,
    channels: filter.channels.map((channel): Filter["channels"][number] => (channel[2] === undefined ? [channel[0], channel[1]] : [channel[0], channel[1], channel[2]]))
  }
}
export function replacement(original: Snapshot<RetainedInterim>, canonical: JsonObject, item: RecoveryLocator) {
  const row = selectedFilter(original, canonical, item)
  if (!row) return unavailable("unsupported-item")
  const key = parseDocumentKey(row.destination.path),
    before = canonical[row.destination.path],
    parent = canonical[row.destination.parentPath]
  if (key?.kind !== "filter" || !isJsonObject(before) || !isJsonObject(before.data) || !isJsonObject(parent)) return unavailable("destination")
  try {
    const setup = decodeDocument(parent, decodeSetup),
      filter = decodeDocument(before, decodeFilter)
    if (setup.kind !== "value" || filter.kind !== "value") return unavailable("destination")
    const retained: Filter = { mode: row.facts.mode, on: row.facts.on, channels: copyJson(row.facts.channels) }
    const current = known(filter.document.data)
    if (sameJson(current, retained)) return unavailable("already-present")
    const prepared = prepareDocumentBody({ kind: "filter", data: { ...before.data, ...retained } })
    if (prepared.kind !== "prepared" || !sameJson(known(decodeFilter(prepared.data)), retained)) return unavailable("unsupported-item")
    return { kind: "replacement" as const, key, parent, before, body: prepared.data, current, retained }
  } catch {
    return unavailable("destination")
  }
}
export function selectedPlaylist(original: Snapshot<RetainedInterim>, canonical: JsonObject, item: RecoveryLocator) {
  if (item.sourceKey !== "playlists" || item.path.length !== 1 || typeof item.path[0] !== "number" || !Number.isSafeInteger(item.path[0]) || item.path[0] < 0) return
  const row = selectedOccurrence(original, canonical, item)
  return row?.kind === "playlist" && row.source.kind === "global" ? row : undefined
}
export function restoreDestination(original: Snapshot<RetainedInterim>, canonical: JsonObject, item: RecoveryLocator, acct: AccountKey) {
  const row = selectedPlaylist(original, canonical, item),
    key: RecoverySetupKey = { kind: "setup", acct }
  if (!row) return { kind: "destination" as const, status: "invalid" as const }
  const before = canonical[documentKey(key)]
  if (before === undefined) return { kind: "destination" as const, status: "no-setup" as const }
  try {
    const setup = decodeDocument(before, decodeSetup)
    if (setup.kind !== "value")
      return { kind: "destination" as const, status: setup.kind === "deleted" ? ("deleted" as const) : setup.kind === "newer-version" ? ("newer-version" as const) : ("invalid" as const) }
    if (!isJsonObject(before) || !isJsonObject(before.data) || !Array.isArray(before.data.autoAdd)) return { kind: "destination" as const, status: "invalid" as const }
    if (setup.document.data.autoAdd.some(entry => entry.pl === row.facts.playlist)) return { kind: "destination" as const, status: "already-present" as const }
    const settings = decodeDocument(canonical["doc:settings"], decodeSettings)
    if (settings.kind !== "value") return { kind: "destination" as const, status: "invalid" as const }
    const shortcuts = settings.document.data.shortcuts.list
    const data = { ...setup.document.data, autoAdd: [...setup.document.data.autoAdd, { pl: row.facts.playlist, takes: "videos" as const }] }
    const prepared = prepareDocumentBody({
      kind: "setup",
      data,
      context: {
        shortcutIds: new Set(shortcuts.map(shortcut => shortcut.id)),
        additionalChosenPlaylists: new Set(shortcuts.some(shortcut => shortcut.watchLaterOnEveryAccount && !Object.hasOwn(data.targets, shortcut.id)) ? ["WL"] : [])
      }
    })
    const exactBody = { ...before.data, autoAdd: [...before.data.autoAdd, { pl: row.facts.playlist, takes: "videos" }] }
    if (prepared.kind !== "prepared" || !sameJson(prepared.data, exactBody)) return { kind: "destination" as const, status: "invalid" as const }
    return { kind: "restore" as const, key, before, body: prepared.data, playlist: row.facts.playlist }
  } catch {
    return { kind: "destination" as const, status: "invalid" as const }
  }
}
export function startingCanonical(checkpoint: Snapshot<ConfirmedRetainedAgreementV2 | InstalledRetainedV3>): JsonObject | undefined {
  const agreed = checkpoint.v === 2 ? checkpoint : checkpoint.agreed,
    original = agreed.retained
  const saved: unknown = original.canonical,
    device: unknown = agreed.agreement.effect.device
  if (!isJsonObject(saved) || !isJsonObject(device)) return
  const canonical: JsonObject = { ...recoveryObject(saved), device: recoveryObject(device) }
  if (checkpoint.v === 3) {
    const derived = deriveInterimInstallationEffect(checkpoint.agreed)
    if (derived.kind !== "effect") return
    for (const doc of derived.effect.documents) canonical[doc.path] = recoveryObject(doc.document)
    for (const cache of derived.effect.caches) canonical[cache.path] = recoveryObject(cache.data)
    if (derived.effect.schema.kind === "set") canonical.schema = derived.effect.schema.value
  }
  return canonical
}
export function deriveHistory(
  before: { readonly kind: "absent" } | { readonly kind: "present"; readonly raw: unknown },
  syncOn: boolean,
  repairs: readonly SyncDocumentRecord[]
): RecoveryStoredObject | undefined {
  let effective: RecoveryStoredObject = before.kind === "absent" ? { kind: "absent" } : { kind: "present", raw: recoveryObject(before.raw) }
  if (repairs.length) {
    if (effective.kind !== "present" || !isJsonObject(effective.raw.pushed)) return
    const pushed = { ...effective.raw.pushed }
    for (const repair of repairs) Object.defineProperty(pushed, repair.name, { value: repair.gen, enumerable: true, configurable: true, writable: true })
    effective = { kind: "present", raw: { ...effective.raw, pushed } }
  }
  const patch = prepareFirstEditHistory({ history: effective, syncOn })
  return patch.kind === "unavailable" ? undefined : patch.kind === "set" ? { kind: "present", raw: patch.sync } : effective
}
export type RecoveryOverlay = { readonly canonical: JsonObject; readonly history: RecoveryStoredObject }
export function validateEffect(raw: unknown, original: Snapshot<RetainedInterim>, overlay: RecoveryOverlay): RecoveryDocumentEffect | undefined {
  if (
    !isJsonObject(raw) ||
    !exactKeys(
      raw,
      raw.kind === "playlist-restore"
        ? ["kind", "item", "key", "before", "after", "history", "scope", "admission"]
        : ["kind", "item", "key", "parent", "before", "after", "history", "scope", "admission"]
    ) ||
    (raw.kind !== "filter-replacement" && raw.kind !== "playlist-restore") ||
    !isJsonObject(raw.item) ||
    !exactKeys(raw.item, ["sourceKey", "path"]) ||
    typeof raw.item.sourceKey !== "string" ||
    !Array.isArray(raw.item.path) ||
    !raw.item.path.every(x => typeof x === "string" || typeof x === "number")
  )
    return
  const item: RecoveryLocator = { sourceKey: raw.item.sourceKey, path: raw.item.path as (string | number)[] }
  const parsed = isJsonObject(raw.key) && typeof raw.key.acct === "string" ? parseDocumentKey(`doc:setup:${raw.key.acct}`) : undefined
  const candidate = raw.kind === "playlist-restore" && parsed?.kind === "setup" ? restoreDestination(original, overlay.canonical, item, parsed.acct) : replacement(original, overlay.canonical, item)
  if (
    (candidate.kind !== "replacement" && candidate.kind !== "restore") ||
    !sameJson(raw.key, candidate.key) ||
    (candidate.kind === "replacement" && !sameJson(raw.parent, candidate.parent)) ||
    !sameJson(raw.before, candidate.before) ||
    !isJsonObject(raw.after)
  )
    return
  const after = raw.after,
    device = decodeDevice(overlay.canonical.device)
  if (
    after.v !== DOCUMENT_VERSION ||
    typeof after.gen !== "string" ||
    !after.gen.trim() ||
    after.gen === candidate.before.gen ||
    typeof after.at !== "number" ||
    !Number.isSafeInteger(after.at) ||
    after.at < 0 ||
    after.by !== device.id ||
    Object.values(overlay.canonical).some(value => isJsonObject(value) && value.gen === after.gen) ||
    !sameJson(after, { ...candidate.before, v: DOCUMENT_VERSION, gen: after.gen, at: after.at, by: device.id, data: candidate.body })
  )
    return
  if (!isJsonObject(raw.history) || !exactKeys(raw.history, ["before", "after"])) return
  const beforeHistory = stored(raw.history.before),
    afterHistory = stored(raw.history.after)
  if (!beforeHistory || !afterHistory || !sameJson(beforeHistory, overlay.history) || !isJsonObject(raw.scope) || !isJsonObject(raw.admission)) return
  let scope: RecoveryScope, admission: RecoveryAdmission
  if (!device.syncOn) {
    if (!sameJson(raw.scope, { kind: "this-browser" }) || !sameJson(raw.admission, { kind: "off" })) return
    scope = { kind: "this-browser" }
    admission = { kind: "off" }
  } else {
    if (beforeHistory.kind !== "present") return
    const state = decodeSyncState(beforeHistory.raw)
    if (
      state.joined === null ||
      !["ok", "full", "update-needed"].includes(state.status) ||
      !sameJson(raw.scope, { kind: "syncing-browsers", joined: state.joined }) ||
      !exactKeys(raw.admission, ["kind", "joined", "requiredRepairs"]) ||
      raw.admission.kind !== "synced" ||
      raw.admission.joined !== state.joined ||
      !Array.isArray(raw.admission.requiredRepairs)
    )
      return
    const repairs: SyncDocumentRecord[] = [],
      names = new Set<string>()
    for (const repair of raw.admission.requiredRepairs) {
      if (!isJsonObject(repair) || !exactKeys(repair, ["key", "name", "gen", "document"]) || typeof repair.name !== "string" || typeof repair.gen !== "string" || !isJsonObject(repair.document)) return
      const key = parseDocumentKey(repair.name)
      if (
        !key ||
        !sameJson(key, repair.key) ||
        documentKey(key) !== repair.name ||
        names.has(repair.name) ||
        repair.document.gen !== repair.gen ||
        !sameJson(overlay.canonical[repair.name], repair.document) ||
        state.pushed[repair.name] === repair.gen
      )
        return
      const decoded = readSyncDocument({ key, items: [{ key: `s:${repair.name.slice(4)}`, value: repair.document }] })
      if (decoded.kind !== "value" && decoded.kind !== "deleted") return
      names.add(repair.name)
      repairs.push({ key, name: repair.name, gen: repair.gen, document: repair.document })
    }
    scope = { kind: "syncing-browsers", joined: state.joined }
    admission = { kind: "synced", joined: state.joined, requiredRepairs: repairs }
  }
  if (!sameJson(deriveHistory(beforeHistory, device.syncOn, admission.kind === "off" ? [] : admission.requiredRepairs), afterHistory)) return
  const common = { before: candidate.before, after, history: { before: beforeHistory, after: afterHistory }, scope, admission }
  return candidate.kind === "restore"
    ? { kind: "playlist-restore", item, key: candidate.key, ...common }
    : { kind: "filter-replacement", item, key: candidate.key, parent: candidate.parent, ...common }
}
// A released archive's receipts are historical facts. Later canonical edits own the live document, so the effect is checked against its own before-image.
export function validateArchivedReplacement(raw: unknown, original: Snapshot<RetainedInterim>, anchor: JsonObject): FilterReplacementEffect | undefined {
  try {
    if (
      !isJsonObject(raw) ||
      !exactKeys(raw, ["kind", "item", "key", "parent", "before", "after", "history", "scope", "admission"]) ||
      raw.kind !== "filter-replacement" ||
      !isJsonObject(raw.item) ||
      !exactKeys(raw.item, ["sourceKey", "path"]) ||
      typeof raw.item.sourceKey !== "string" ||
      !Array.isArray(raw.item.path) ||
      !raw.item.path.every(x => typeof x === "string" || typeof x === "number")
    )
      return
    const item: RecoveryLocator = { sourceKey: raw.item.sourceKey, path: raw.item.path as (string | number)[] }
    const row = selectedFilter(original, anchor, item),
      key = row && parseDocumentKey(row.destination.path)
    if (!row || key?.kind !== "filter" || !sameJson(raw.key, key) || !isJsonObject(raw.before) || !isJsonObject(raw.before.data) || !isJsonObject(raw.parent) || !isJsonObject(raw.after)) return
    const setup = decodeDocument(raw.parent, decodeSetup),
      filter = decodeDocument(raw.before, decodeFilter)
    if (setup.kind !== "value" || filter.kind !== "value") return
    const retained: Filter = { mode: row.facts.mode, on: row.facts.on, channels: copyJson(row.facts.channels) }
    if (sameJson(known(filter.document.data), retained)) return
    const prepared = prepareDocumentBody({ kind: "filter", data: { ...raw.before.data, ...retained } })
    const after = raw.after
    if (
      prepared.kind !== "prepared" ||
      after.v !== DOCUMENT_VERSION ||
      typeof after.gen !== "string" ||
      !after.gen.trim() ||
      after.gen === raw.before.gen ||
      typeof after.at !== "number" ||
      !Number.isSafeInteger(after.at) ||
      after.at < 0 ||
      typeof after.by !== "string" ||
      !after.by.trim() ||
      !sameJson(after, { ...raw.before, v: DOCUMENT_VERSION, gen: after.gen, at: after.at, by: after.by, data: prepared.data })
    )
      return
    if (!isJsonObject(raw.history) || !exactKeys(raw.history, ["before", "after"]) || !isJsonObject(raw.scope) || !isJsonObject(raw.admission)) return
    const beforeHistory = stored(raw.history.before),
      afterHistory = stored(raw.history.after)
    if (!beforeHistory || !afterHistory) return
    let scope: RecoveryScope, admission: RecoveryAdmission
    if (sameJson(raw.scope, { kind: "this-browser" }) && sameJson(raw.admission, { kind: "off" })) {
      scope = { kind: "this-browser" }
      admission = { kind: "off" }
    } else {
      if (beforeHistory.kind !== "present") return
      const state = decodeSyncState(beforeHistory.raw)
      if (
        state.joined === null ||
        !sameJson(raw.scope, { kind: "syncing-browsers", joined: state.joined }) ||
        !exactKeys(raw.admission, ["kind", "joined", "requiredRepairs"]) ||
        raw.admission.kind !== "synced" ||
        raw.admission.joined !== state.joined ||
        !Array.isArray(raw.admission.requiredRepairs)
      )
        return
      const repairs: SyncDocumentRecord[] = [],
        names = new Set<string>()
      for (const repair of raw.admission.requiredRepairs) {
        if (!isJsonObject(repair) || !exactKeys(repair, ["key", "name", "gen", "document"]) || typeof repair.name !== "string" || typeof repair.gen !== "string" || !isJsonObject(repair.document))
          return
        const repairKey = parseDocumentKey(repair.name)
        if (!repairKey || !sameJson(repairKey, repair.key) || documentKey(repairKey) !== repair.name || names.has(repair.name) || repair.document.gen !== repair.gen) return
        names.add(repair.name)
        repairs.push({ key: repairKey, name: repair.name, gen: repair.gen, document: repair.document })
      }
      scope = { kind: "syncing-browsers", joined: state.joined }
      admission = { kind: "synced", joined: state.joined, requiredRepairs: repairs }
    }
    if (!sameJson(deriveHistory(beforeHistory, scope.kind === "syncing-browsers", admission.kind === "off" ? [] : admission.requiredRepairs), afterHistory)) return
    return {
      kind: "filter-replacement",
      item,
      key,
      parent: copyJson(raw.parent),
      before: copyJson(raw.before),
      after: copyJson(after),
      history: { before: beforeHistory, after: afterHistory },
      scope,
      admission
    }
  } catch {
    return
  }
}
function validateRestoreHistory(raw: JsonObject, item: RecoveryLocator, key: RecoverySetupKey): PlaylistRestoreEffect | undefined {
  if (!isJsonObject(raw.history) || !exactKeys(raw.history, ["before", "after"]) || !isJsonObject(raw.scope) || !isJsonObject(raw.admission)) return
  const beforeHistory = stored(raw.history.before),
    afterHistory = stored(raw.history.after)
  if (!beforeHistory || !afterHistory) return
  let scope: RecoveryScope, admission: RecoveryAdmission
  if (sameJson(raw.scope, { kind: "this-browser" }) && sameJson(raw.admission, { kind: "off" })) {
    scope = { kind: "this-browser" }
    admission = { kind: "off" }
  } else {
    if (beforeHistory.kind !== "present") return
    const state = decodeSyncState(beforeHistory.raw)
    if (
      state.joined === null ||
      !sameJson(raw.scope, { kind: "syncing-browsers", joined: state.joined }) ||
      !exactKeys(raw.admission, ["kind", "joined", "requiredRepairs"]) ||
      raw.admission.kind !== "synced" ||
      raw.admission.joined !== state.joined ||
      !Array.isArray(raw.admission.requiredRepairs)
    )
      return
    const repairs: SyncDocumentRecord[] = [],
      names = new Set<string>()
    for (const repair of raw.admission.requiredRepairs) {
      if (!isJsonObject(repair) || !exactKeys(repair, ["key", "name", "gen", "document"]) || typeof repair.name !== "string" || typeof repair.gen !== "string" || !isJsonObject(repair.document)) return
      const repairKey = parseDocumentKey(repair.name)
      if (!repairKey || !sameJson(repairKey, repair.key) || documentKey(repairKey) !== repair.name || names.has(repair.name) || repair.document.gen !== repair.gen) return
      names.add(repair.name)
      repairs.push({ key: repairKey, name: repair.name, gen: repair.gen, document: repair.document })
    }
    scope = { kind: "syncing-browsers", joined: state.joined }
    admission = { kind: "synced", joined: state.joined, requiredRepairs: repairs }
  }
  if (!sameJson(deriveHistory(beforeHistory, scope.kind === "syncing-browsers", admission.kind === "off" ? [] : admission.requiredRepairs), afterHistory)) return
  if (!isJsonObject(raw.before) || !isJsonObject(raw.after)) return
  return { kind: "playlist-restore", item, key, before: copyJson(raw.before), after: copyJson(raw.after), history: { before: beforeHistory, after: afterHistory }, scope, admission }
}
export function validateArchivedRestore(raw: unknown, original: Snapshot<RetainedInterim>, anchor: JsonObject): PlaylistRestoreEffect | undefined {
  try {
    if (
      !isJsonObject(raw) ||
      !exactKeys(raw, ["kind", "item", "key", "before", "after", "history", "scope", "admission"]) ||
      raw.kind !== "playlist-restore" ||
      !isJsonObject(raw.item) ||
      !exactKeys(raw.item, ["sourceKey", "path"]) ||
      raw.item.sourceKey !== "playlists" ||
      !Array.isArray(raw.item.path) ||
      raw.item.path.length !== 1 ||
      typeof raw.item.path[0] !== "number" ||
      !Number.isSafeInteger(raw.item.path[0]) ||
      raw.item.path[0] < 0 ||
      !isJsonObject(raw.key) ||
      typeof raw.key.acct !== "string" ||
      !isJsonObject(raw.before) ||
      !isJsonObject(raw.before.data) ||
      !Array.isArray(raw.before.data.autoAdd) ||
      !isJsonObject(raw.after) ||
      !isJsonObject(raw.history)
    )
      return
    const key = parseDocumentKey(`doc:setup:${raw.key.acct}`),
      item: RecoveryLocator = { sourceKey: "playlists", path: [raw.item.path[0]] }
    const row = selectedPlaylist(original, anchor, item)
    if (!row || key?.kind !== "setup" || !sameJson(key, raw.key) || decodeDocument(raw.before, decodeSetup).kind !== "value") return
    const setup = decodeSetup(raw.before.data),
      after = raw.after
    if (
      setup.autoAdd.some(entry => entry.pl === row.facts.playlist) ||
      after.v !== DOCUMENT_VERSION ||
      typeof after.gen !== "string" ||
      !after.gen.trim() ||
      after.gen === raw.before.gen ||
      typeof after.at !== "number" ||
      !Number.isSafeInteger(after.at) ||
      after.at < 0 ||
      typeof after.by !== "string" ||
      !after.by.trim() ||
      !sameJson(after, {
        ...raw.before,
        v: DOCUMENT_VERSION,
        gen: after.gen,
        at: after.at,
        by: after.by,
        data: { ...raw.before.data, autoAdd: [...raw.before.data.autoAdd, { pl: row.facts.playlist, takes: "videos" }] }
      })
    )
      return
    return validateRestoreHistory(raw, item, key)
  } catch {
    return
  }
}

export type RecoveryCheckpoint = Snapshot<ConfirmedRetainedAgreementV2 | InstalledRetainedV3 | RetainedRecoveryV4 | RetainedCanonicalAuthorityV5>
export function resolutions(checkpoint: RecoveryCheckpoint): readonly ResolutionOccurrence[] {
  return checkpoint.v === 5 ? [...archiveResolutions(checkpoint.archive), ...checkpoint.resolutions] : checkpoint.v === 4 ? checkpoint.resolutions : []
}

export type CompletedRecoveryV4 = Omit<RetainedRecoveryV4, "basis" | "pending"> & {
  readonly basis: { readonly checkpoint: InstalledRetainedV3; readonly history: RecoveryStoredObject }
  readonly pending: { readonly kind: "none" }
}
export type RetainedArchiveV5 = { readonly kind: "installed-v3"; readonly checkpoint: InstalledRetainedV3 } | { readonly kind: "completed-v4"; readonly checkpoint: CompletedRecoveryV4 }
export type AuthorityAnchorV5 = {
  readonly canonical: JsonObject
  readonly history: RetainedInstallationHistory
  readonly join: { readonly kind: "absent" } | { readonly kind: "off"; readonly raw: JsonObject }
}
export type FixtureRetirementReceipt = { readonly kind: "fixture-producers-retired"; readonly handoffId: string; readonly sourceEpoch: string }
export type AuthorityHandoffV5 =
  | { readonly kind: "accepted"; readonly handoffId: string; readonly sourceEpoch: string; readonly anchor: AuthorityAnchorV5 }
  | { readonly kind: "canonical"; readonly handoffId: string; readonly sourceEpoch: string; readonly anchor: AuthorityAnchorV5; readonly retirement: FixtureRetirementReceipt }
export type RetainedCanonicalAuthorityV5 = {
  readonly v: 5
  readonly kind: "retained-interim"
  readonly archive: RetainedArchiveV5
  readonly handoff: AuthorityHandoffV5
  readonly resolutions: readonly RecoveryResolution[]
  readonly pending: RecoveryPending
}

export function archiveRetained(archive: Snapshot<RetainedArchiveV5>): Snapshot<RetainedInterim> {
  return archive.kind === "installed-v3" ? archive.checkpoint.agreed.retained : recoveryRetained(archive.checkpoint)
}

type ArchivedReceipt =
  | { readonly kind: "discarded"; readonly item: RecoveryLocator }
  | {
      readonly kind: "filter-replaced"
      readonly effect: {
        readonly item: RecoveryLocator
        readonly key: { readonly acct: string; readonly playlist: string }
        readonly after: JsonObject
        readonly history: { readonly after: RecoveryStoredObject }
      }
    }
  | {
      readonly kind: "playlist-restored"
      readonly effect: {
        readonly item: RecoveryLocator
        readonly key: { readonly acct: string }
        readonly after: JsonObject
        readonly history: { readonly after: RecoveryStoredObject }
      }
    }
export function archiveResolutions(archive: Snapshot<RetainedArchiveV5>): readonly ArchivedReceipt[] {
  // The archive reader validated these receipts; this view avoids recursively mapping JSON and branded strings.
  return archive.kind === "completed-v4" ? (archive.checkpoint.resolutions as unknown as readonly ArchivedReceipt[]) : []
}

export function retainedRecoveryDifference(input: {
  readonly checkpoint: Snapshot<RetainedRecoveryV4>
  readonly current: InterimPersistenceSnapshot
  readonly history: RecoveryStoredObject
}): "source" | "canonical" | "history" | "checkpoint" | undefined {
  const { checkpoint, current, history } = input,
    original = recoveryRetained(checkpoint)
  if (!sameJson(current.source, original.source)) return "source"
  if (current.checkpoint.kind !== "present" || !sameJson(current.checkpoint.value, checkpoint)) return "checkpoint"
  if (!sameJson(current.historicalAuthorization, original.historicalAuthorization) || !sameJson(current.priorCredentialPresence, original.priorCredentialPresence)) return "history"
  const canonical = startingCanonical(checkpoint.basis.checkpoint)
  if (!canonical) return "canonical"
  let expectedHistory = checkpoint.basis.history
  for (const resolution of checkpoint.resolutions)
    if (resolution.kind !== "discarded") {
      canonical[documentKey(effectKey(resolution.effect.key))] = recoveryObject(resolution.effect.after)
      expectedHistory = resolution.effect.history.after
    }
  if (checkpoint.pending.kind !== "none") {
    const effect = checkpoint.pending.effect,
      name = documentKey(effectKey(effect.key))
    if (!sameJson(current.canonical[name], effect.before) && !sameJson(current.canonical[name], effect.after)) return "canonical"
    canonical[name] = recoveryObject(current.canonical[name])
    if (!sameJson(history, effect.history.before) && !sameJson(history, effect.history.after)) return "history"
  } else if (!sameJson(history, expectedHistory)) return "history"
  if (!sameJson(current.canonical, canonical)) return "canonical"
}
