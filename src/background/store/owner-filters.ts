import {
  DOCUMENT_VERSION,
  DecodeError,
  decodeDocument,
  decodeFilter,
  decodeSetup,
  decodeSyncState,
  documentKey,
  isAccountKey,
  parseDocumentKey,
  isPlaylistId,
  isChannelId,
  type Filter,
  type AccountKey,
  type PlaylistId,
  type DocumentKey
} from "../../shared/model"
import { prepareFirstEditHistory } from "./first-edit-provenance"
import { isJsonValue, type JsonObject, type JsonValue } from "../../shared/contracts/json"
import { changeFilterChannel, changeFilterSetting, refreshChannelLabel, type ChannelLabel, type FilterSettingResult } from "./channel-filter-edit"
import { deferSyncDocument, planSyncWrite, sameSyncJson } from "./sync-write-admission"
import { prepareDocumentBody } from "./write-preparation"
import type { Snapshot } from "../../shared/model/settings-view"
import type { LocalFilterChange, FilterChannelChange, KeptFiltersResult, ChannelLabelRefresh, ChannelLabelResult, LocalFilterWriteResult, LocalFilterWriter } from "./local-filter-writer"
import { type SyncEvent, authority, isJsonObject, snapshot, repairedHistory, type Owner } from "./owner-coordinator"

function channelLabel(raw: unknown): raw is ChannelLabel {
  return (
    Array.isArray(raw) &&
    (raw.length === 2 || raw.length === 3) &&
    isChannelId(raw[0]) &&
    typeof raw[1] === "string" &&
    raw[1].length <= 1000 &&
    (raw.length === 2 || (typeof raw[2] === "string" && raw[2].length <= 1000))
  )
}
function filterChannelChange(raw: FilterChannelChange): raw is FilterChannelChange {
  return (
    isJsonObject(raw) &&
    isAccountKey(raw.acct) &&
    isPlaylistId(raw.playlist) &&
    channelLabel(raw.channel) &&
    (raw.action === "list" || raw.action === "unlist") &&
    (raw.mode === null || raw.mode === "allow" || raw.mode === "deny") &&
    (raw.clearListedChannels === "not-confirmed" || (raw.clearListedChannels === "confirmed" && (raw.expectedGeneration === null || typeof raw.expectedGeneration === "string")))
  )
}

/** One filter document's edit. `scope: "any"` also reaches kept and orphaned filters, as a label refresh must (YT-CF-17). */
type FilterEdit = {
  readonly acct: AccountKey
  readonly playlist: PlaylistId
  readonly scope: "auto-add" | "any"
  readonly allowance?: "headroom"
  plan(current: Snapshot<Filter> | undefined, gen: string | null): FilterSettingResult | { readonly kind: "invalid" }
}

/** Filter edits: filter settings and channels, kept-filter removal and channel label refresh. */
export function createOwnerFilters(owner: Owner) {
  function settingEdit(change: LocalFilterChange): FilterEdit {
    return {
      acct: change.acct,
      playlist: change.playlist,
      scope: "auto-add",
      plan(current, gen) {
        const result = changeFilterSetting({ current, desired: change.desired, clearListedChannels: change.clearListedChannels })
        if (result.kind === "confirmation-required") return { kind: "invalid" }
        if (
          result.kind === "changed" &&
          current &&
          current.mode !== change.desired.mode &&
          current.channels.length > 0 &&
          (change.clearListedChannels !== "confirmed" || change.expectedGeneration !== gen)
        )
          return { kind: "invalid" }
        return result
      }
    }
  }

  function channelEdit(change: FilterChannelChange): FilterEdit {
    return {
      acct: change.acct,
      playlist: change.playlist,
      scope: "auto-add",
      plan(current, gen) {
        const result = changeFilterChannel({ current, channel: change.channel, action: change.action, mode: change.mode, clearListedChannels: change.clearListedChannels })
        if (result.kind === "confirmation-required") return { kind: "invalid" }
        if (
          result.kind === "changed" &&
          current &&
          change.mode !== null &&
          current.mode !== change.mode &&
          current.channels.length > 0 &&
          (change.clearListedChannels !== "confirmed" || change.expectedGeneration !== gen)
        )
          return { kind: "invalid" }
        return result
      }
    }
  }

  // SYNC-14's Remove kept filters: every filter whose playlist its account no longer auto-adds to becomes a tombstone,
  // so a synced copy that's full gets its room back and other browsers drop their copies too.
  async function removeKeptFiltersInLane(event: SyncEvent | undefined): Promise<KeptFiltersResult> {
    const records = await owner.guardedLocal.get(null)
    if (owner.ownerDisposed()) return { kind: "unavailable", reason: "stale" }
    const ready = authority(records)
    if (ready.kind !== "ready") return ready
    if (!isJsonObject(records)) return { kind: "unavailable", reason: "stale" }
    const before = snapshot(records),
      at = owner.ownerDeps.now(),
      documents: { key: DocumentKey & { kind: "filter" }; document: JsonObject }[] = []
    for (const [name, raw] of Object.entries(before)) {
      const key = parseDocumentKey(name)
      if (key?.kind !== "filter" || !isJsonObject(raw)) continue
      try {
        const filter = decodeDocument(raw, decodeFilter),
          setup = decodeDocument(before[documentKey({ kind: "setup", acct: key.acct })], decodeSetup)
        if (filter.kind !== "value" || setup.kind !== "value" || setup.document.data.autoAdd.some(entry => entry.pl === key.playlist)) continue
      } catch (error) {
        if (error instanceof DecodeError) continue
        throw error
      }
      const document: JsonObject = { ...raw, v: DOCUMENT_VERSION, gen: owner.ownerDeps.generation(), at, by: ready.device.id, deleted: true }
      delete document.data
      documents.push({ key, document })
    }
    const [first, ...rest] = documents
    if (!first) return { kind: "removed", filters: 0 }
    const writes: Record<string, JsonValue> = Object.fromEntries(documents.map(row => [documentKey(row.key), row.document]))
    if (ready.device.syncOn) {
      const admission = planSyncWrite({ local: before, sync: await owner.ownerSync.get(), intent: { kind: "changed-batch", documents: [first, ...rest] } })
      if (admission.kind === "unavailable") return { kind: "unavailable", reason: "sync-writer-required" }
      if (admission.kind === "refused") return { kind: "result", result: { refused: admission.reason } }
      if (admission.kind === "planned" && ready.history) {
        const repaired = repairedHistory(ready.history.raw, admission.repairs)
        if (repaired) writes.sync = repaired
      }
    }
    const effective = writes.sync ?? ready.history?.raw
    const patch = prepareFirstEditHistory({ history: effective === undefined || !isJsonObject(effective) ? { kind: "absent" } : { kind: "present", raw: effective }, syncOn: ready.device.syncOn })
    if (patch.kind === "unavailable") return { kind: "unavailable", reason: "sync-writer-required" }
    if (patch.kind === "set") writes.sync = patch.sync
    const current = await owner.guardedLocal.get(null)
    if (owner.ownerDisposed() || !isJsonObject(current) || !sameSyncJson(before, current)) return { kind: "unavailable", reason: "stale" }
    const expected = snapshot({ ...before, ...writes })
    try {
      await owner.guardedLocal.set(writes)
    } catch {
      owner.ownerState.claimConfirmation = "unconfirmed"
      owner.deactivate("stopped")
      return { kind: "unconfirmed", cause: { kind: "readback" } }
    }
    try {
      const confirmed = await owner.guardedLocal.get(null)
      if (owner.ownerDisposed() || !isJsonObject(confirmed) || !sameSyncJson(expected, confirmed)) {
        owner.ownerState.claimConfirmation = "unconfirmed"
        owner.deactivate("stopped")
        return { kind: "unconfirmed", cause: { kind: owner.ownerDisposed() ? "authority" : "readback" } }
      }
    } catch (error) {
      owner.ownerState.claimConfirmation = "unconfirmed"
      owner.deactivate("stopped")
      return { kind: "unconfirmed", cause: { kind: "read-failed", error } }
    }
    for (const row of documents) owner.emitView({ kind: "filter-changed", source: "local", acct: row.key.acct, playlist: row.key.playlist })
    if (ready.device.syncOn) {
      owner.ownerState.quietUntil = owner.ownerDeps.syncClock.now() + 2000
      owner.ownerCommands.receive.armReceive(Math.max(owner.ownerState.quietUntil, owner.mutationPace.nextInvocation), event)
    }
    return { kind: "removed", filters: documents.length }
  }

  async function refreshLabelsInLane(request: ChannelLabelRefresh, event: SyncEvent | undefined): Promise<ChannelLabelResult> {
    const records = await owner.guardedLocal.get(null)
    if (owner.ownerDisposed()) return { kind: "unavailable", reason: "stale" }
    const playlists: PlaylistId[] = []
    for (const [name, raw] of Object.entries(records)) {
      const key = parseDocumentKey(name)
      if (key?.kind !== "filter" || key.acct !== request.acct) continue
      try {
        const filter = decodeDocument(raw, decodeFilter)
        if (filter.kind === "value" && refreshChannelLabel(filter.document.data, request.channel).kind === "changed") playlists.push(key.playlist)
      } catch (error) {
        if (!(error instanceof DecodeError)) throw error
      }
    }
    let filters = 0
    for (const playlist of playlists) {
      const result = await execute({ acct: request.acct, playlist, scope: "any", allowance: "headroom", plan: current => refreshChannelLabel(current, request.channel) }, owner.ownerDeps.now(), event)
      if (result.kind !== "result") return result
      if ("ok" in result.result) filters++
    }
    return { kind: "refreshed", filters }
  }

  async function execute(change: FilterEdit, at: number, event: SyncEvent | undefined): Promise<LocalFilterWriteResult> {
    if (owner.ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "stale" }
    const invalid = { kind: "result", result: { refused: "invalid" } } as const
    const ok = { kind: "result", result: { ok: true } } as const
    const setupKey = documentKey({ kind: "setup", acct: change.acct })
    const filterKey = documentKey({ kind: "filter", acct: change.acct, playlist: change.playlist })
    const initial = await owner.guardedLocal.get(["schema", "device", "sync", setupKey, filterKey])
    if (owner.ownerDisposed()) return { kind: "unavailable", reason: "stale" }
    const initialAuthority = authority(initial)
    if (initialAuthority.kind !== "ready") return initialAuthority
    if (!isJsonObject(initial[setupKey])) return { kind: "unavailable", reason: "account-context" }
    if (Object.hasOwn(initial, filterKey) && !isJsonValue(initial[filterKey])) return invalid
    if (!isJsonObject(initial)) return initialAuthority.device.syncOn ? { kind: "unavailable", reason: "sync-writer-required" } : invalid
    let records = snapshot(initial)
    let exhaustive = false
    for (;;) {
      const ready = authority(records)
      if (ready.kind === "unavailable") return ready
      const { device, history } = ready
      owner.observeOff(device.syncOn)

      const rawSetup = records[setupKey]
      if (!isJsonObject(rawSetup)) return { kind: "unavailable", reason: "account-context" }
      try {
        const setup = decodeDocument(rawSetup, decodeSetup)
        if (setup.kind !== "value" || (change.scope === "auto-add" && !setup.document.data.autoAdd.some(entry => entry.pl === change.playlist))) {
          return { kind: "unavailable", reason: "account-context" }
        }
      } catch (error) {
        if (error instanceof DecodeError) return { kind: "unavailable", reason: "account-context" }
        throw error
      }

      const rawFilter = records[filterKey]
      if (Object.hasOwn(records, filterKey) && !isJsonValue(rawFilter)) return invalid
      let filter
      try {
        filter = decodeDocument(rawFilter, decodeFilter)
      } catch (error) {
        if (error instanceof DecodeError) return invalid
        throw error
      }
      if (filter.kind === "newer-version") return { kind: "result", result: { refused: "update-needed" } }
      if (device.syncOn) {
        if (!exhaustive) {
          const complete = await owner.guardedLocal.get(null)
          if (owner.ownerDisposed()) return { kind: "unavailable", reason: "stale" }
          if (Object.hasOwn(complete, filterKey) && !isJsonValue(complete[filterKey])) return invalid
          if (!isJsonObject(complete)) return device.syncOn ? { kind: "unavailable", reason: "sync-writer-required" } : invalid
          records = snapshot(complete)
          exhaustive = true
          continue
        }
      }

      const current = filter.kind === "value" ? filter.document.data : undefined
      const result = change.plan(current, filter.kind === "value" ? filter.document.gen : null)
      if (result.kind === "unchanged") {
        if (!device.syncOn) return ok
        const admission = planSyncWrite({
          local: records,
          sync: await owner.ownerSync.get(),
          allowance: change.allowance,
          intent: { kind: "unchanged", key: { kind: "filter", acct: change.acct, playlist: change.playlist } }
        })
        if (admission.kind === "unavailable") return { kind: "unavailable", reason: "sync-writer-required" }
        return admission.kind === "refused" ? { kind: "result", result: { refused: admission.reason } } : ok
      }
      if (result.kind !== "changed") return invalid

      if (!exhaustive) {
        const complete = await owner.guardedLocal.get(null)
        if (owner.ownerDisposed()) return { kind: "unavailable", reason: "stale" }
        if (!isJsonObject(complete)) return device.syncOn ? { kind: "unavailable", reason: "sync-writer-required" } : invalid
        records = snapshot(complete)
        exhaustive = true
        continue
      }
      const prepared = prepareDocumentBody({ kind: "filter", data: result.filter })
      if (prepared.kind !== "prepared") return invalid
      const envelope = {
        ...(isJsonObject(rawFilter) ? rawFilter : {}),
        v: DOCUMENT_VERSION,
        gen: owner.ownerDeps.generation(),
        at,
        by: device.id,
        data: prepared.data
      }
      if ("deleted" in envelope) delete envelope.deleted
      if (!isJsonObject(envelope)) throw new TypeError("Writer produced a non-JSON envelope")
      if (decodeDocument(envelope, decodeFilter).kind !== "value") throw new TypeError("Writer produced an unsupported Filter")
      const items: Record<string, JsonObject> = { [filterKey]: envelope }
      if (device.syncOn) {
        const admission = planSyncWrite({
          local: records,
          sync: await owner.ownerSync.get(),
          allowance: change.allowance,
          intent: {
            kind: "changed",
            key: { kind: "filter", acct: change.acct, playlist: change.playlist },
            document: envelope
          }
        })
        if (admission.kind === "unavailable") return { kind: "unavailable", reason: "sync-writer-required" }
        if (admission.kind === "refused" && !(admission.reason === "sync-full" && change.allowance === "headroom" && history)) return { kind: "result", result: { refused: admission.reason } }
        if (admission.kind === "refused" && history) items.sync = deferSyncDocument(history.raw, filterKey, envelope.gen)
        if (admission.kind === "planned" && history) {
          const repaired = repairedHistory(history.raw, admission.repairs)
          if (repaired) items.sync = repaired
        }
      }
      const effective = items.sync ?? history?.raw
      const patch = prepareFirstEditHistory({ history: effective === undefined ? { kind: "absent" } : { kind: "present", raw: effective }, syncOn: device.syncOn })
      if (patch.kind === "unavailable") return { kind: "unavailable", reason: "sync-writer-required" }
      if (patch.kind === "set") items.sync = patch.sync
      if (owner.ownerDisposed()) return { kind: "unavailable", reason: "stale" }
      const before = await owner.guardedLocal.get(null)
      if (owner.ownerDisposed()) return { kind: "unavailable", reason: "stale" }
      if (!isJsonObject(before) || !sameSyncJson(records, before)) return { kind: "unavailable", reason: "stale" }
      const expected = snapshot({ ...records, ...items })
      function uncertain(cause: Extract<LocalFilterWriteResult, { kind: "unconfirmed" }>["cause"]): LocalFilterWriteResult {
        owner.ownerState.claimConfirmation = "unconfirmed"
        owner.deactivate("stopped")
        return { kind: "unconfirmed", cause }
      }
      try {
        await owner.guardedLocal.set(items)
      } catch (error) {
        uncertain({ kind: "readback" })
        throw error
      }
      try {
        const confirmed = await owner.guardedLocal.get(null)
        if (owner.ownerDisposed()) return uncertain({ kind: "authority" })
        if (!isJsonObject(confirmed) || !sameSyncJson(expected, confirmed)) return uncertain({ kind: "readback" })
      } catch (error) {
        return uncertain({ kind: "read-failed", error })
      }
      owner.emitView({ kind: "filter-changed", source: "local", acct: change.acct, playlist: change.playlist })
      if (device.syncOn) {
        owner.ownerState.quietUntil = owner.ownerDeps.syncClock.now() + 2000
        const gate = history && decodeSyncState(history.raw).opaqueWrite?.gate
        if (!gate || owner.ownerState.observedGate !== undefined) owner.ownerCommands.receive.armReceive(Math.max(owner.ownerState.quietUntil, owner.mutationPace.nextInvocation), event)
      }
      return ok
    }
  }
  const writer: Pick<LocalFilterWriter, "change" | "changeFilterChannel" | "removeKeptFilters" | "refreshChannelLabels"> = {
    async change(origin, change) {
      if (owner.ownerState.writerLifetime.kind === "disposed") throw new Error("Writer disposed")
      if (owner.ownerState.initialization !== "ok") return { kind: "unavailable", reason: owner.ownerState.initialization === "newer-layout" ? "newer-layout" : "startup" }
      if (owner.ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "stale" }
      if (origin.kind !== "ui" || origin.incognito !== false || !Number.isInteger(origin.windowId) || origin.windowId < 0) {
        return { kind: "result", result: { refused: "private" } }
      }
      const at = owner.ownerDeps.now()
      const event = owner.ownerCommands.flush.ingress("edit")
      const requested: LocalFilterChange = { ...change, desired: { ...change.desired } }
      return owner.ownerEnqueue(() => execute(settingEdit(requested), at, event))
    },
    async changeFilterChannel(origin, change) {
      if (owner.ownerState.writerLifetime.kind === "disposed") throw new Error("Writer disposed")
      if (owner.ownerState.initialization !== "ok") return { kind: "unavailable", reason: owner.ownerState.initialization === "newer-layout" ? "newer-layout" : "startup" }
      if (owner.ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "stale" }
      if (origin.kind !== "ui" || origin.incognito !== false || !Number.isInteger(origin.windowId) || origin.windowId < 0) {
        return { kind: "result", result: { refused: "private" } }
      }
      if (!filterChannelChange(change)) return { kind: "result", result: { refused: "invalid" } }
      const at = owner.ownerDeps.now()
      const event = owner.ownerCommands.flush.ingress("edit")
      const requested = structuredClone(change)
      return owner.ownerEnqueue(() => execute(channelEdit(requested), at, event))
    },
    async removeKeptFilters(origin) {
      if (owner.ownerState.writerLifetime.kind === "disposed") throw new Error("Writer disposed")
      if (owner.ownerState.initialization !== "ok") return { kind: "unavailable", reason: owner.ownerState.initialization === "newer-layout" ? "newer-layout" : "startup" }
      if (owner.ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "stale" }
      if (origin.kind !== "ui" || origin.incognito !== false || !Number.isInteger(origin.windowId) || origin.windowId < 0) {
        return { kind: "result", result: { refused: "private" } }
      }
      const event = owner.ownerCommands.flush.ingress("edit")
      return owner.ownerEnqueue(() => removeKeptFiltersInLane(event))
    },
    async refreshChannelLabels(request) {
      if (owner.ownerState.writerLifetime.kind === "disposed") throw new Error("Writer disposed")
      if (!isJsonObject(request) || !isAccountKey(request.acct) || typeof request.private !== "boolean" || !channelLabel(request.channel)) return { kind: "refused", reason: "invalid" }
      if (request.private) return { kind: "refused", reason: "private" }
      if (owner.ownerState.initialization !== "ok") return { kind: "unavailable", reason: owner.ownerState.initialization === "newer-layout" ? "newer-layout" : "startup" }
      if (owner.ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "stale" }
      const event = owner.ownerCommands.flush.ingress("edit")
      const requested = structuredClone(request)
      return owner.ownerEnqueue(() => refreshLabelsInLane(requested, event))
    }
  }
  return { writer }
}
