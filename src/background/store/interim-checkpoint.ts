import { isJsonValue, type JsonObject } from "../../shared/contracts/json"
import { detachAgreement, freezeAgreement } from "./consent-agreement"
import { sameSyncJson } from "./sync-write-admission"
import { readRetainedInterim, jsonObject, dataRecord, copy, frozen, retainedAgreementDevice, type RetainedInterimRead, type RetainedAgreementV2, type RetainedInterim } from "./interim-persistence"
import { deriveInterimInstallationEffect, readInterimInstallationHistory, retainedInstallationDifference, type RetainedInstallationV3, type ConfirmedRetainedAgreementV2 } from "./interim-installation"
import { isRecord } from "../../shared/model/codec"
import { CONSENT_VERSION } from "../../shared/model/documents"
import type { Snapshot } from "../../shared/model/settings-view"
import {
  stored,
  startingCanonical,
  recoveryRetained,
  validateDiscardResolution,
  recoveryLocatorIdentity,
  validateEffect,
  documentResolution,
  documentPending,
  validateArchivedReplacement,
  validateArchivedRestore,
  resolutionItem,
  archiveResolutions,
  archiveRetained,
  type RetainedRecoveryV4,
  type RetainedCanonicalAuthorityV5,
  type InstalledRetainedV3,
  type RecoveryOverlay,
  type RecoveryResolution,
  type RecoveryStoredObject,
  type RetainedArchiveV5,
  type AuthorityAnchorV5,
  type AuthorityHandoffV5
} from "./interim-recovery-record"
import { decodeDevice, decodeSyncState, documentKey } from "../../shared/model"
import { readSyncJoinCheckpoint } from "./sync-join-persistence"

function object(raw: unknown): raw is JsonObject {
  return raw !== null && typeof raw === "object" && !Array.isArray(raw) && isJsonValue(raw)
}
function json(raw: unknown): JsonObject {
  if (!object(raw)) throw new TypeError("Recovery requires a JSON object")
  return detachAgreement(raw)
}
function same(a: unknown, b: unknown): boolean {
  return isJsonValue(a) && isJsonValue(b) && sameSyncJson(a, b)
}
function exact(raw: JsonObject, keys: readonly string[]): boolean {
  return Object.keys(raw).length === keys.length && keys.every(key => Object.hasOwn(raw, key))
}
function text(raw: unknown): raw is string {
  return typeof raw === "string" && raw.trim() !== ""
}

export type RetainedCheckpointRead =
  | RetainedInterimRead
  | { readonly kind: "agreement"; readonly checkpoint: Snapshot<RetainedAgreementV2> }
  | { readonly kind: "installation"; readonly checkpoint: Snapshot<RetainedInstallationV3> }
  | { readonly kind: "recovery"; readonly checkpoint: Snapshot<RetainedRecoveryV4> }
  | { readonly kind: "authority"; readonly checkpoint: Snapshot<RetainedCanonicalAuthorityV5> }

export function readRetainedCheckpoint(raw: unknown): RetainedCheckpointRead {
  if (!isRecord(raw)) return readRetainedInterim(raw)
  const version = Object.getOwnPropertyDescriptor(raw, "v")?.value
  if (typeof version === "number" && Number.isSafeInteger(version) && version > 5) return { kind: "newer-version", version }
  if (version === 5) return readCanonicalAuthorityRecord(raw)
  if (version === 4) return readRetainedRecovery(raw)
  if (version === 3) {
    if (
      !jsonObject(raw) ||
      raw.kind !== "retained-interim" ||
      !dataRecord(raw.installation) ||
      Object.keys(raw.installation).length !== 2 ||
      !["accepted", "installed"].includes(String(raw.installation.kind)) ||
      !dataRecord(raw.installation.history)
    )
      return { kind: "invalid" }
    const nested = readRetainedCheckpoint(raw.agreed),
      history = raw.installation.history
    if (
      nested.kind !== "agreement" ||
      nested.checkpoint.agreement.kind !== "confirmed" ||
      !((history.kind === "absent" && Object.keys(history).length === 1) || (history.kind === "present" && Object.keys(history).length === 2 && jsonObject(history.raw)))
    )
      return { kind: "invalid" }
    const checked = readInterimInstallationHistory(history.kind === "absent" ? {} : { sync: history.raw as JsonObject })
    const agreed = { ...nested.checkpoint, agreement: { ...nested.checkpoint.agreement, kind: "confirmed" as const } }
    if (checked.kind !== "history" || deriveInterimInstallationEffect(agreed).kind !== "effect") return { kind: "invalid" }
    const checkpoint: RetainedInstallationV3 = {
      ...raw,
      v: 3,
      kind: "retained-interim",
      agreed: copy(raw.agreed as unknown as ConfirmedRetainedAgreementV2),
      installation: { kind: raw.installation.kind === "accepted" ? "accepted" : "installed", history: checked.history }
    }
    return { kind: "installation", checkpoint: frozen(checkpoint) }
  }
  if (version !== 2) return readRetainedInterim(raw)
  if (
    !jsonObject(raw) ||
    raw.kind !== "retained-interim" ||
    !dataRecord(raw.agreement) ||
    !["accepted", "confirmed"].includes(String(raw.agreement.kind)) ||
    Object.keys(raw.agreement).some(key => !["kind", "effect"].includes(key)) ||
    !dataRecord(raw.agreement.effect) ||
    Object.keys(raw.agreement.effect).some(key => !["consent", "device"].includes(key))
  )
    return { kind: "invalid" }
  const original = readRetainedInterim(raw.retained),
    effect = raw.agreement.effect
  if (
    original.kind !== "valid" ||
    !jsonObject(effect.consent) ||
    Object.keys(effect.consent).length !== 2 ||
    effect.consent.v !== CONSENT_VERSION ||
    typeof effect.consent.at !== "number" ||
    !Number.isSafeInteger(effect.consent.at) ||
    effect.consent.at < 0 ||
    !jsonObject(effect.device)
  )
    return { kind: "invalid" }
  const consent = { v: CONSENT_VERSION, at: effect.consent.at }
  const device = retainedAgreementDevice(original.checkpoint, consent)
  if (!device || !same(device, effect.device)) return { kind: "invalid" }
  const checkpoint: RetainedAgreementV2 = {
    ...raw,
    v: 2,
    kind: "retained-interim",
    retained: copy(raw.retained as unknown as RetainedInterim),
    agreement: { kind: raw.agreement.kind === "accepted" ? "accepted" : "confirmed", effect: { consent, device } }
  }
  return { kind: "agreement", checkpoint: frozen(checkpoint) }
}

export function readRetainedRecovery(raw: unknown): { readonly kind: "recovery"; readonly checkpoint: Snapshot<RetainedRecoveryV4> } | { readonly kind: "invalid" } {
  const invalid = { kind: "invalid" } as const
  try {
    if (
      !object(raw) ||
      raw.v !== 4 ||
      raw.kind !== "retained-interim" ||
      !object(raw.basis) ||
      !exact(raw.basis, ["checkpoint", "history"]) ||
      !object(raw.basis.checkpoint) ||
      ![2, 3].includes(Number(raw.basis.checkpoint.v)) ||
      !Array.isArray(raw.resolutions) ||
      !object(raw.pending)
    )
      return invalid
    const read = readRetainedCheckpoint(raw.basis.checkpoint),
      history = stored(raw.basis.history)
    let basisCheckpoint: Snapshot<ConfirmedRetainedAgreementV2 | InstalledRetainedV3>
    if (read.kind === "agreement" && read.checkpoint.agreement.kind === "confirmed") basisCheckpoint = { ...read.checkpoint, agreement: { ...read.checkpoint.agreement, kind: "confirmed" } }
    else if (read.kind === "installation" && read.checkpoint.installation.kind === "installed")
      basisCheckpoint = { ...read.checkpoint, installation: { ...read.checkpoint.installation, kind: "installed" } }
    else return invalid
    const canonical = startingCanonical(basisCheckpoint)
    if (!canonical || !history) return invalid
    const device = decodeDevice(canonical.device)
    if (device.consent?.v !== CONSENT_VERSION) return invalid
    if (history.kind === "absent") {
      if (device.syncOn) return invalid
    } else {
      const state = decodeSyncState(history.raw)
      if (device.syncOn ? state.joined === null || !["ok", "full", "update-needed"].includes(state.status) : state.status !== "off") return invalid
    }
    const original = recoveryRetained(basisCheckpoint)
    if (
      read.kind === "installation" &&
      retainedInstallationDifference({
        checkpoint: read.checkpoint,
        history,
        current: {
          source: json(original.source),
          canonical,
          checkpoint: { kind: "present", value: read.checkpoint },
          historicalAuthorization: original.historicalAuthorization,
          priorCredentialPresence: original.priorCredentialPresence
        }
      })
    )
      return invalid
    let overlay: RecoveryOverlay = { canonical, history }
    const resolutions: RecoveryResolution[] = [],
      locators = new Set<string>()
    for (const resolution of raw.resolutions) {
      const discard = validateDiscardResolution(resolution, original, overlay.canonical)
      if (discard) {
        const identity = recoveryLocatorIdentity(discard.item)
        if (locators.has(identity)) return invalid
        locators.add(identity)
        resolutions.push(discard)
        continue
      }
      if (!object(resolution) || !exact(resolution, ["kind", "effect"]) || (resolution.kind !== "filter-replaced" && resolution.kind !== "playlist-restored")) return invalid
      const effect = validateEffect(resolution.effect, original, overlay)
      if (!effect || resolution.kind !== documentResolution(effect).kind || locators.has(recoveryLocatorIdentity(effect.item))) return invalid
      locators.add(recoveryLocatorIdentity(effect.item))
      resolutions.push(documentResolution(effect))
      overlay = { canonical: { ...overlay.canonical, [documentKey(effect.key)]: effect.after }, history: effect.history.after }
    }
    let pending: RetainedRecoveryV4["pending"]
    if (raw.pending.kind === "none" && exact(raw.pending, ["kind"])) pending = { kind: "none" }
    else if ((raw.pending.kind === "filter-replacement" || raw.pending.kind === "playlist-restore") && exact(raw.pending, ["kind", "effect"])) {
      const effect = validateEffect(raw.pending.effect, original, overlay)
      if (!effect || raw.pending.kind !== effect.kind || locators.has(recoveryLocatorIdentity(effect.item))) return invalid
      pending = documentPending(effect)
    } else return invalid
    const checkpoint: unknown = { ...raw, v: 4, kind: "retained-interim", basis: { checkpoint: basisCheckpoint, history }, resolutions, pending }
    return { kind: "recovery", checkpoint: freezeAgreement(checkpoint) as Snapshot<RetainedRecoveryV4> }
  } catch {
    return invalid
  }
}

export type CanonicalAuthorityRecordRead = { readonly kind: "authority"; readonly checkpoint: Snapshot<RetainedCanonicalAuthorityV5> } | { readonly kind: "invalid" }

// The historical after-image is derived once from evidence, never from today's canonical records.
function historicalAnchor(archive: Snapshot<RetainedArchiveV5>): { readonly canonical: JsonObject; readonly history: RecoveryStoredObject } | undefined {
  const basis = archive.kind === "installed-v3" ? archive.checkpoint : archive.checkpoint.basis.checkpoint
  const canonical = startingCanonical(basis)
  if (!canonical) return
  const initial: unknown = archive.kind === "installed-v3" ? basis.installation.history : archive.checkpoint.basis.history
  let history = detachAgreement(initial) as RecoveryStoredObject
  for (const resolution of archiveResolutions(archive)) {
    switch (resolution.kind) {
      case "discarded":
        break
      case "filter-replaced":
        canonical[`doc:filter:${resolution.effect.key.acct}:${resolution.effect.key.playlist}`] = detachAgreement(resolution.effect.after)
        history = resolution.effect.history.after
        break
      case "playlist-restored":
        canonical[`doc:setup:${resolution.effect.key.acct}`] = detachAgreement(resolution.effect.after)
        history = resolution.effect.history.after
        break
      default: {
        const exhaustive: never = resolution
        return exhaustive
      }
    }
  }
  return { canonical, history }
}
function readArchive(raw: unknown): Snapshot<RetainedArchiveV5> | undefined {
  if (!object(raw) || !exact(raw, ["kind", "checkpoint"]) || !object(raw.checkpoint)) return
  if (raw.kind === "installed-v3") {
    if (raw.checkpoint.v !== 3) return
    const read = readRetainedCheckpoint(raw.checkpoint)
    if (read.kind !== "installation" || read.checkpoint.installation.kind !== "installed") return
    return { kind: "installed-v3", checkpoint: { ...read.checkpoint, installation: { ...read.checkpoint.installation, kind: "installed" } } }
  }
  if (raw.kind !== "completed-v4" || raw.checkpoint.v !== 4) return
  const read = readRetainedRecovery(raw.checkpoint)
  if (read.kind !== "recovery" || read.checkpoint.pending.kind !== "none" || read.checkpoint.basis.checkpoint.v !== 3) return
  const basis = read.checkpoint.basis.checkpoint
  if (basis.installation.kind !== "installed") return
  return { kind: "completed-v4", checkpoint: { ...read.checkpoint, basis: { ...read.checkpoint.basis, checkpoint: basis }, pending: { kind: "none" } } }
}
function readAnchor(raw: unknown, archive: Snapshot<RetainedArchiveV5>): AuthorityAnchorV5 | undefined {
  if (!object(raw) || !exact(raw, ["canonical", "history", "join"]) || !object(raw.canonical) || !object(raw.history) || !object(raw.join)) return
  const historical = historicalAnchor(archive)
  if (!historical || !same(raw.canonical, historical.canonical) || !same(raw.history, historical.history)) return
  const history: JsonObject | undefined =
    raw.history.kind === "absent" && exact(raw.history, ["kind"])
      ? {}
      : raw.history.kind === "present" && exact(raw.history, ["kind", "raw"]) && object(raw.history.raw)
        ? { sync: raw.history.raw }
        : undefined
  const checked = history && readInterimInstallationHistory(history)
  if (checked?.kind !== "history") return
  let join: AuthorityAnchorV5["join"]
  if (raw.join.kind === "absent" && exact(raw.join, ["kind"])) join = { kind: "absent" }
  else if (raw.join.kind === "off" && exact(raw.join, ["kind", "raw"]) && object(raw.join.raw)) {
    const read = readSyncJoinCheckpoint(raw.join.raw)
    if (read.kind !== "valid" || read.checkpoint.phase !== "off") return
    join = { kind: "off", raw: detachAgreement(raw.join.raw) }
  } else return
  return { canonical: detachAgreement(raw.canonical), history: checked.history, join }
}
function readHandoff(raw: unknown, archive: Snapshot<RetainedArchiveV5>): AuthorityHandoffV5 | undefined {
  if (!object(raw) || !text(raw.handoffId) || !text(raw.sourceEpoch)) return
  const anchor = readAnchor(raw.anchor, archive)
  if (!anchor) return
  const base = { handoffId: raw.handoffId, sourceEpoch: raw.sourceEpoch, anchor }
  if (raw.kind === "accepted" && exact(raw, ["kind", "handoffId", "sourceEpoch", "anchor"])) return { kind: "accepted", ...base }
  if (raw.kind !== "canonical" || !exact(raw, ["kind", "handoffId", "sourceEpoch", "anchor", "retirement"])) return
  const retirement = raw.retirement
  if (
    !object(retirement) ||
    !exact(retirement, ["kind", "handoffId", "sourceEpoch"]) ||
    retirement.kind !== "fixture-producers-retired" ||
    retirement.handoffId !== raw.handoffId ||
    retirement.sourceEpoch !== raw.sourceEpoch
  )
    return
  return { kind: "canonical", ...base, retirement: { kind: "fixture-producers-retired", handoffId: raw.handoffId, sourceEpoch: raw.sourceEpoch } }
}
export function readCanonicalAuthorityRecord(raw: unknown): CanonicalAuthorityRecordRead {
  const invalid = { kind: "invalid" } as const
  try {
    if (!object(raw) || raw.v !== 5 || raw.kind !== "retained-interim" || !Array.isArray(raw.resolutions) || !object(raw.pending)) return invalid
    const archive = readArchive(raw.archive)
    const handoff = archive && readHandoff(raw.handoff, archive)
    if (!archive || !handoff) return invalid
    const original = archiveRetained(archive),
      anchor = handoff.anchor.canonical
    const occurrences = new Set(archiveResolutions(archive).map(x => recoveryLocatorIdentity(resolutionItem(x))))
    const resolutions: RecoveryResolution[] = []
    for (const resolution of raw.resolutions) {
      if (handoff.kind !== "canonical") return invalid
      const discard = validateDiscardResolution(resolution, original, anchor)
      if (discard) {
        const identity = recoveryLocatorIdentity(discard.item)
        if (occurrences.has(identity)) return invalid
        occurrences.add(identity)
        resolutions.push(discard)
        continue
      }
      if (!object(resolution) || !exact(resolution, ["kind", "effect"]) || (resolution.kind !== "filter-replaced" && resolution.kind !== "playlist-restored")) return invalid
      const effect = resolution.kind === "playlist-restored" ? validateArchivedRestore(resolution.effect, original, anchor) : validateArchivedReplacement(resolution.effect, original, anchor)
      if (!effect || occurrences.has(recoveryLocatorIdentity(effect.item))) return invalid
      occurrences.add(recoveryLocatorIdentity(effect.item))
      resolutions.push(documentResolution(effect))
    }
    let pending: RetainedCanonicalAuthorityV5["pending"]
    if (raw.pending.kind === "none" && exact(raw.pending, ["kind"])) pending = { kind: "none" }
    else if (handoff.kind === "canonical" && (raw.pending.kind === "filter-replacement" || raw.pending.kind === "playlist-restore") && exact(raw.pending, ["kind", "effect"])) {
      const effect = raw.pending.kind === "playlist-restore" ? validateArchivedRestore(raw.pending.effect, original, anchor) : validateArchivedReplacement(raw.pending.effect, original, anchor)
      if (!effect || occurrences.has(recoveryLocatorIdentity(effect.item))) return invalid
      pending = documentPending(effect)
    } else return invalid
    const checkpoint: unknown = {
      ...raw,
      v: 5,
      kind: "retained-interim",
      archive: { kind: archive.kind, checkpoint: detachAgreement(raw.archive as JsonObject).checkpoint },
      handoff,
      resolutions,
      pending
    }
    return { kind: "authority", checkpoint: freezeAgreement(checkpoint) as Snapshot<RetainedCanonicalAuthorityV5> }
  } catch {
    return invalid
  }
}
