import { accountLabelState, checkedAccountLabel, labelCheckDue, planAccountLabel, sameAccountLabel, type AccountLabelsOwner, type AccountLabelSeen, type AccountLabelWrite } from "./account-label"
import { decodeAccountCache, emptyAccountCache, LAST_ACCOUNT_KEY, type AccountLabel, isAccountKey, isVideoId, isPlaylistId, readStoredUnclaimed, type AccountKey } from "../../shared/model"
import {
  PlaylistCacheCapture,
  cacheDeviceAuthority,
  cacheSetupState,
  readCacheRecord,
  planCacheAbsorption,
  cacheJson,
  validCacheInput,
  type PlaylistCacheRead,
  type PlaylistCacheWrite,
  type CacheAbsorption
} from "./playlist-cache"
import { agreementOrigin } from "./consent-agreement"
import { isJsonValue, type JsonObject, type JsonValue, isJsonObject } from "../../shared/contracts/json"
import { sameSyncJson } from "./sync-write-admission"
import {
  createProgressPruneClock,
  planProgressSave,
  progressAuthority,
  progressReadKeys,
  readProgressEntry,
  type ProgressLoad,
  type ProgressSave,
  type ProgressSaveRequest,
  type ProgressRequest
} from "./progress"
import { executeSetupEdit, type SetupDestinationResult } from "./setup-edit-execution"
import { parseSetupMarkRequest, planSetupMarks, readAccountSetup, type SetupMark } from "./setup-edit"
import type { ClaimNoticeRead } from "./claim-notice"
import {
  parseSessionMemory,
  planSessionChange,
  sessionAccountCurrent,
  sessionEditAccount,
  type SessionChange,
  type SessionRead,
  type SessionWrite,
  type SessionUnavailableReason,
  type SessionRevision
} from "./session-memory"
import {
  isTabProjectionRequest,
  isNormalWindowRouting,
  readProjectionDevice,
  projectTabStorage,
  projectLastAccount,
  type TabProjectionRequest,
  type TabProjectionRead,
  type TabProjectionUnavailable,
  type TabProjectionInvalid
} from "./tab-projection"
import { pendingAccountRemovalKey } from "./account-removal-record"
import { authority, repairedHistory, type SyncEvent, type Owner } from "./owner-coordinator"
import type { UnclaimedDiscard, LocalFilterWriter } from "./local-filter-writer"

type CacheCaptureState = { readonly acct: AccountKey; readonly revision: SessionRevision; readonly device: JsonValue; consumed: boolean }

function progressRequest(request: ProgressRequest): ProgressRequest | null {
  return request !== null && typeof request === "object" && isAccountKey(request.acct) && isVideoId(request.video) && typeof request.private === "boolean"
    ? { acct: request.acct, video: request.video, private: request.private }
    : null
}
function progressParts(value: unknown): [number, number][] | null {
  if (!Array.isArray(value) || value.length > 10_000) return null
  const parts: [number, number][] = []
  for (const part of value) {
    if (!Array.isArray(part) || part.length !== 2) return null
    const [start, end] = part
    if (typeof start !== "number" || typeof end !== "number" || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return null
    parts.push([start, end])
  }
  return parts
}

/** Accounts and session: account labels, the playlist cache, playlist progress, tab projection and the session. */
export function createOwnerAccounts(owner: Owner) {
  let sessionSequence = 0

  function noticeUnavailable(): Extract<ClaimNoticeRead, { kind: "unavailable" }> | undefined {
    if (owner.ownerState.initialization !== "ok") return { kind: "unavailable", reason: owner.ownerState.initialization === "newer-layout" ? "newer-layout" : "startup" }
    if (owner.ownerDisposed() || owner.ownerAccess.pending("import") || owner.ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "stale" }
  }

  function setupUnavailable(): Extract<SetupDestinationResult, { kind: "unavailable" }> | undefined {
    if (owner.ownerAccess.pending("import")) return { kind: "unavailable", reason: "stale" }
    if (owner.ownerAccess.protocolHeld) return { kind: "unavailable", reason: "consent-held" }
    if (owner.ownerDisposed()) return { kind: "unavailable", reason: "disposed" }
    if (owner.ownerState.initialization !== "ok") return { kind: "unavailable", reason: owner.ownerState.initialization === "newer-layout" ? "newer-layout" : "startup" }
    if (owner.ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "stale" }
  }
  function sessionUnavailable(): { readonly kind: "unavailable"; readonly reason: SessionUnavailableReason } | undefined {
    const blocked = owner.ownerCommands.removal.removalUnavailable()
    if (blocked)
      return {
        kind: "unavailable",
        reason: blocked.reason === "newer-layout" || blocked.reason === "startup" || blocked.reason === "disposed" || blocked.reason === "consent-held" ? blocked.reason : "stale"
      }
    if (!owner.ownerSession) return { kind: "unavailable", reason: "session-host" }
  }
  // Session work shares the owner lane, so removal, Setup and AddFlow never interleave their session reads and writes.
  async function readSessionInLane(): Promise<SessionRead> {
    const blocked = sessionUnavailable()
    if (blocked || !owner.ownerSession) return blocked ?? { kind: "unavailable", reason: "session-host" }
    await owner.guardedLocal.get([pendingAccountRemovalKey])
    const stopped = sessionUnavailable()
    if (stopped) return stopped
    return readSessionSnapshotInLane()
  }
  async function readSessionSnapshotInLane(): Promise<SessionRead> {
    const blocked = sessionUnavailable()
    if (blocked || !owner.ownerSession) return blocked ?? { kind: "unavailable", reason: "session-host" }
    let raw
    try {
      raw = await owner.ownerSession.get()
    } catch {
      return sessionUnavailable() ?? { kind: "unavailable", reason: "stale" }
    }
    const stopped = sessionUnavailable()
    if (stopped) return stopped
    const memory = parseSessionMemory(raw)
    if (!memory) return { kind: "unavailable", reason: "session-layout" }
    return { kind: "memory", memory, revision: owner.sessionRevisionView(), sequence: ++sessionSequence }
  }
  function projectionUnavailable(): TabProjectionUnavailable | undefined {
    const blocked = owner.ownerCommands.removal.removalUnavailable()
    if (blocked)
      return {
        kind: "unavailable",
        reason: blocked.reason === "consent-held" || blocked.reason === "startup" || blocked.reason === "newer-layout" || blocked.reason === "disposed" ? blocked.reason : "stale"
      }
  }
  async function readProjectionRecordsInLane(): Promise<
    | { readonly kind: "records"; readonly records: Readonly<Record<string, unknown>>; readonly device: Extract<ReturnType<typeof readProjectionDevice>, { kind: "ready" }> }
    | TabProjectionUnavailable
    | TabProjectionInvalid
  > {
    const blocked = projectionUnavailable()
    if (blocked) return blocked
    let records: Readonly<Record<string, unknown>>
    try {
      records = await owner.removalLocal.get(null)
    } catch {
      return projectionUnavailable() ?? { kind: "unavailable", reason: "stale" }
    }
    const stopped = projectionUnavailable()
    if (stopped) return stopped
    // A read must not resume the transaction through guardedLocal.get().
    if (owner.ownerAccess.pending("import")) return { kind: "unavailable", reason: "stale" }
    if (Object.hasOwn(records, pendingAccountRemovalKey)) return { kind: "unavailable", reason: "pending-removal" }
    const device = readProjectionDevice(records)
    return device.kind === "ready" ? { kind: "records", records, device } : device
  }
  const cacheOwner = Object.freeze({})
  const cacheCaptures = new WeakMap<PlaylistCacheCapture, CacheCaptureState>()
  const labelLookups = new WeakMap<PlaylistCacheCapture, { readonly label: AccountLabel | null; readonly checkedAt: number; completed: boolean }>()
  function labelCaptureCurrent(capture: PlaylistCacheCapture, records: Readonly<Record<string, unknown>>): boolean {
    const saved = cacheCaptures.get(capture)
    return (
      !!saved &&
      sessionAccountCurrent(saved.revision, owner.sessionRevisionView(), saved.acct) &&
      sameSyncJson(saved.device, cacheDeviceAuthority(records.device)) &&
      cacheSetupState(records, saved.acct) === "live"
    )
  }
  async function seeAccountLabelInLane(request: Parameters<AccountLabelsOwner["seeAccountLabel"]>[0]): Promise<AccountLabelSeen> {
    try {
      const read = await readPlaylistCacheInLane(request)
      if (read.kind !== "cache") return read
      if (read.authority.kind !== "eligible") return { kind: "no-setup" }
      const capture = read.authority.capture,
        saved = cacheCaptures.get(capture)
      if (!saved) return { kind: "refused", reason: "revoked" }
      const current = await readProjectionRecordsInLane()
      if (current.kind !== "records") return current
      if (!labelCaptureCurrent(capture, current.records)) return { kind: "refused", reason: "revoked" }
      if (!isJsonObject(current.records) || !isJsonObject(current.records.device)) return { kind: "invalid", part: "device" }
      if (authority(current.records).kind !== "ready") return { kind: "unavailable", reason: "stale" }
      const state = accountLabelState(current.records, request.acct)
      if (state.kind !== "label") return state.kind === "no-setup" ? { kind: "no-setup" } : { kind: "unavailable", reason: "stale" }
      const due = labelCheckDue(state.checkedAt, request.at, state.label),
        items: JsonObject = {}
      const lastChanged = current.device.lastAccount !== request.acct
      if (lastChanged) items[LAST_ACCOUNT_KEY] = request.acct
      const key = `cache:${request.acct}`
      if (due) {
        const raw = current.records[key] ?? emptyAccountCache()
        decodeAccountCache(raw)
        if (!isJsonObject(raw)) return { kind: "invalid", part: "cache" }
        items[key] = { ...raw, labelAt: request.at }
      }
      const latest = await readProjectionRecordsInLane()
      if (latest.kind !== "records") return latest
      if (!labelCaptureCurrent(capture, latest.records) || !owner.agreementSame(current.records, latest.records)) return { kind: "refused", reason: "revoked" }
      let write: "resolved" | "rejected" = "resolved"
      if (Object.keys(items).length) {
        try {
          await owner.removalLocal.set(items)
        } catch {
          write = "rejected"
        }
        let after
        try {
          after = await readProjectionRecordsInLane()
        } catch {
          after = undefined
        }
        if (after?.kind === "records" && write === "rejected" && labelCaptureCurrent(capture, after.records) && owner.agreementSame(after.records, current.records))
          return { kind: "failed", stage: "set" }
        if (after?.kind !== "records" || write === "rejected" || !labelCaptureCurrent(capture, after.records) || !owner.agreementSame(after.records, { ...current.records, ...items })) {
          owner.ownerState.claimConfirmation = "unconfirmed"
          owner.deactivate("stopped")
          return { kind: "unconfirmed", write }
        }
      }
      saved.consumed = true
      const checkedAt = due ? request.at : state.checkedAt
      if (checkedAt === null) return { kind: "refused", reason: "invalid" }
      if (due) labelLookups.set(capture, { label: structuredClone(state.label), checkedAt, completed: false })
      return { kind: due ? "lookup" : "current", capture, label: structuredClone(state.label), checkedAt, lastAccount: lastChanged ? "committed" : "unchanged" }
    } catch {
      return { kind: "failed", stage: "read" }
    }
  }
  async function markPlaylistsInLane(acct: AccountKey, marks: readonly SetupMark[]): Promise<SetupDestinationResult> {
    const blocked = setupUnavailable()
    if (blocked) return blocked
    const arrival = owner.ownerState.writerLifetime.kind === "active" ? owner.ownerCommands.flush.flushClock() : undefined
    const result = await executeSetupEdit(
      {
        local: owner.guardedLocal,
        sync: owner.ownerSync,
        authority: records => (owner.retainedHold(records) ? { kind: "unavailable", reason: "startup" } : authority(records)),
        repairHistory: repairedHistory,
        disposed: owner.ownerDisposed,
        now: owner.ownerDeps.now,
        generation: owner.ownerDeps.generation,
        remove: owner.ownerCommands.removal.runAccountRemoval
      },
      acct,
      records => planSetupMarks(records, acct, marks),
      "headroom"
    )
    if (result.kind === "unconfirmed" || (result.kind === "failed" && result.stage === "set")) {
      owner.ownerState.claimConfirmation = "unconfirmed"
      owner.deactivate("stopped")
    }
    if (result.kind === "committed") {
      owner.ownerEmit({ kind: "setup-changed", source: "local", acct })
      owner.ownerState.quietUntil = owner.ownerDeps.syncClock.now() + 2000
      if (owner.ownerState.writerLifetime.kind === "active")
        owner.ownerCommands.receive.armReceive(
          Math.max(owner.ownerState.quietUntil, owner.mutationPace.nextInvocation),
          arrival ? { kind: "edit", ...arrival, epoch: owner.ownerState.ownerEpoch } : undefined
        )
    }
    return result
  }
  // A Missing mark clears once a list read shows the playlist again (DATA-21).
  async function clearListedMissing(input: CacheAbsorption, write: PlaylistCacheWrite): Promise<void> {
    if (input.kind !== "list" || (write.kind !== "committed" && write.kind !== "unchanged")) return
    const read = readAccountSetup(await owner.guardedLocal.get(null), input.acct)
    if (read.kind !== "value" || read.view.kind !== "live") return
    const marks = read.view.setup.marks,
      listed = new Set<string>(input.rows.map(row => row.id))
    const cleared = Object.keys(marks).flatMap((playlist): SetupMark[] => (marks[playlist] === "missing" && listed.has(playlist) && isPlaylistId(playlist) ? [{ playlist, mark: "clear" }] : []))
    if (cleared.length) await markPlaylistsInLane(input.acct, cleared)
  }
  async function completeAccountLabelInLane(capture: PlaylistCacheCapture, input: Parameters<AccountLabelsOwner["completeAccountLabel"]>[1]): Promise<AccountLabelWrite> {
    const lookup = labelLookups.get(capture),
      saved = cacheCaptures.get(capture)
    if (!lookup || lookup.completed || !saved || saved.acct !== input.acct) return { kind: "stale" }
    lookup.completed = true
    const label = checkedAccountLabel(input.label)
    if (!label) return { kind: "setup", result: { kind: "result", result: { refused: "invalid" } } }
    const result = await executeSetupEdit(
      {
        local: owner.guardedLocal,
        sync: owner.ownerSync,
        authority: records => (owner.retainedHold(records) ? { kind: "unavailable", reason: "startup" } : authority(records)),
        repairHistory: repairedHistory,
        disposed: owner.ownerDisposed,
        now: owner.ownerDeps.now,
        generation: owner.ownerDeps.generation,
        remove: owner.ownerCommands.removal.runAccountRemoval
      },
      input.acct,
      records => {
        const state = accountLabelState(records, input.acct)
        return labelCaptureCurrent(capture, records) && state.kind === "label" && state.checkedAt === lookup.checkedAt
          ? planAccountLabel(records, input.acct, lookup.label, label)
          : { kind: "stale", reason: "setup" }
      },
      "headroom"
    )
    if (result.kind === "unconfirmed" || (result.kind === "failed" && result.stage === "set")) {
      owner.ownerState.claimConfirmation = "unconfirmed"
      owner.deactivate("stopped")
    }
    if (result.kind === "committed") {
      owner.ownerEmit({ kind: "setup-changed", source: "local", acct: input.acct })
      owner.ownerState.quietUntil = owner.ownerDeps.syncClock.now() + 2000
      if (owner.ownerState.writerLifetime.kind === "active") {
        const arrival = owner.ownerCommands.flush.flushClock()
        const event: SyncEvent | undefined = arrival ? { kind: "edit", ...arrival, epoch: owner.ownerState.ownerEpoch } : undefined
        owner.ownerCommands.receive.armReceive(Math.max(owner.ownerState.quietUntil, owner.mutationPace.nextInvocation), event)
      }
      return { kind: "committed", label, checkedAt: lookup.checkedAt }
    }
    if (result.kind !== "unchanged") return result.kind === "stale" ? { kind: "stale" } : { kind: "setup", result }
    try {
      const current = await readProjectionRecordsInLane()
      if (current.kind !== "records" || !labelCaptureCurrent(capture, current.records)) return { kind: "stale" }
      const state = accountLabelState(current.records, input.acct)
      return state.kind === "label" && sameAccountLabel(state.label, label) && state.checkedAt === lookup.checkedAt ? { kind: "current", label, checkedAt: lookup.checkedAt } : { kind: "stale" }
    } catch {
      return { kind: "stale" }
    }
  }
  async function readPlaylistCacheInLane(request: { readonly acct: AccountKey; readonly private: boolean }): Promise<PlaylistCacheRead> {
    const first = await readProjectionRecordsInLane()
    if (first.kind !== "records") return first
    const setup = cacheSetupState(first.records, request.acct)
    if (setup === "invalid") return { kind: "invalid", part: "setup" }
    if (setup === "newer-version") return { kind: "unavailable", reason: "stale" }
    if (setup === "none") return { kind: "cache", cache: null, authority: { kind: "caller-owned", reason: "no-setup" } }
    let cache
    try {
      cache = readCacheRecord(first.records, request.acct, owner.ownerDeps.now())
    } catch {
      return { kind: "invalid", part: "cache" }
    }
    const latest = await readProjectionRecordsInLane()
    if (latest.kind !== "records") return latest
    if (
      cacheSetupState(latest.records, request.acct) !== "live" ||
      !sameSyncJson(cacheDeviceAuthority(first.records.device), cacheDeviceAuthority(latest.records.device)) ||
      !owner.agreementSame(first.records[`cache:${request.acct}`] ?? null, latest.records[`cache:${request.acct}`] ?? null)
    )
      return { kind: "unavailable", reason: "stale" }
    if (request.private) return { kind: "cache", cache, authority: { kind: "caller-owned", reason: "private" } }
    const capture = new PlaylistCacheCapture(request.acct, { owner: cacheOwner, reset: owner.ownerState.sessionRevision, account: owner.sessionAccounts.get(request.acct) ?? 0 })
    cacheCaptures.set(capture, { acct: request.acct, revision: owner.sessionRevisionView(), device: cacheDeviceAuthority(latest.records.device), consumed: false })
    return { kind: "cache", cache, authority: { kind: "eligible", capture } }
  }
  async function absorbPlaylistCacheInLane(capture: PlaylistCacheCapture, input: CacheAbsorption): Promise<PlaylistCacheWrite> {
    const saved = cacheCaptures.get(capture)
    if (!saved || saved.consumed || saved.acct !== input.acct) return { kind: "refused", reason: "capture" }
    saved.consumed = true
    if (!validCacheInput(input)) return { kind: "refused", reason: "invalid" }
    if (!sessionAccountCurrent(saved.revision, owner.sessionRevisionView(), saved.acct)) return { kind: "refused", reason: "revoked" }
    const current = await readProjectionRecordsInLane()
    if (current.kind !== "records") return current
    if (!sameSyncJson(saved.device, cacheDeviceAuthority(current.records.device))) return { kind: "refused", reason: "revoked" }
    const setup = cacheSetupState(current.records, saved.acct)
    if (setup !== "live") return setup === "invalid" ? { kind: "invalid", part: "setup" } : { kind: "refused", reason: "no-setup" }
    let planned
    try {
      planned = planCacheAbsorption(readCacheRecord(current.records, saved.acct, owner.ownerDeps.now()), input, owner.ownerDeps.now())
    } catch {
      return { kind: "refused", reason: "invalid" }
    }
    const key = `cache:${saved.acct}`,
      value = cacheJson(planned)
    if (isJsonValue(current.records[key]) && sameSyncJson(current.records[key], value)) return { kind: "unchanged", cache: planned }
    const latest = await readProjectionRecordsInLane()
    if (latest.kind !== "records") return latest
    if (
      !sessionAccountCurrent(saved.revision, owner.sessionRevisionView(), saved.acct) ||
      !sameSyncJson(saved.device, cacheDeviceAuthority(latest.records.device)) ||
      cacheSetupState(latest.records, saved.acct) !== "live" ||
      !owner.agreementSame(current.records[key] ?? null, latest.records[key] ?? null)
    )
      return { kind: "refused", reason: "revoked" }
    let write: "resolved" | "rejected" = "resolved"
    try {
      await owner.removalLocal.set({ [key]: value })
    } catch {
      write = "rejected"
    }
    const after = await readProjectionRecordsInLane()
    if (
      after.kind === "records" &&
      write === "rejected" &&
      owner.agreementSame(current.records[key] ?? null, after.records[key] ?? null) &&
      sessionAccountCurrent(saved.revision, owner.sessionRevisionView(), saved.acct) &&
      cacheSetupState(after.records, saved.acct) === "live" &&
      sameSyncJson(saved.device, cacheDeviceAuthority(after.records.device))
    )
      return { kind: "failed", stage: "set" }
    if (
      after.kind !== "records" ||
      write === "rejected" ||
      !sessionAccountCurrent(saved.revision, owner.sessionRevisionView(), saved.acct) ||
      cacheSetupState(after.records, saved.acct) !== "live" ||
      !sameSyncJson(saved.device, cacheDeviceAuthority(after.records.device)) ||
      !owner.agreementSame(after.records[key], value)
    ) {
      owner.ownerState.claimConfirmation = "unconfirmed"
      owner.deactivate("stopped")
      return { kind: "unconfirmed", write, cause: after.kind === "records" ? "readback" : "stopped" }
    }
    return { kind: "committed", cache: planned }
  }
  const progressPrune = createProgressPruneClock()
  async function readProgressRecordsInLane(
    keys: readonly string[]
  ): Promise<{ readonly kind: "records"; readonly records: Readonly<Record<string, unknown>> } | TabProjectionUnavailable | TabProjectionInvalid> {
    const blocked = projectionUnavailable()
    if (blocked) return blocked
    let records: Readonly<Record<string, unknown>>
    try {
      records = await owner.removalLocal.get(["schema", "device", pendingAccountRemovalKey, ...keys])
    } catch {
      return projectionUnavailable() ?? { kind: "unavailable", reason: "stale" }
    }
    const stopped = projectionUnavailable()
    if (stopped) return stopped
    if (owner.ownerAccess.pending("import")) return { kind: "unavailable", reason: "stale" }
    if (Object.hasOwn(records, pendingAccountRemovalKey)) return { kind: "unavailable", reason: "pending-removal" }
    const device = readProjectionDevice(records)
    return device.kind === "ready" ? { kind: "records", records } : device
  }
  async function loadProgressInLane(request: ProgressRequest): Promise<ProgressLoad> {
    const read = await readProgressRecordsInLane(progressReadKeys(request.acct, request.video, false))
    if (read.kind !== "records") return read
    return progressAuthority(read.records, request.acct) ?? readProgressEntry(read.records, request.acct, request.video, owner.ownerDeps.now())
  }
  async function saveProgressInLane(request: ProgressSaveRequest): Promise<ProgressSave> {
    const now = owner.ownerDeps.now()
    const prune = progressPrune.due(request.acct, now)
    const read = await readProgressRecordsInLane(progressReadKeys(request.acct, request.video, prune))
    if (read.kind !== "records") return read
    const refused = progressAuthority(read.records, request.acct)
    if (refused) return refused
    const items = planProgressSave(read.records, request, now, prune)
    if (prune) progressPrune.done(request.acct, now)
    if (Object.keys(items).length === 0) return { kind: "unchanged" }
    try {
      await owner.removalLocal.set(items)
    } catch {
      return { kind: "failed", stage: "set" }
    }
    return { kind: "committed" }
  }
  async function readTabProjectionInLane(request: TabProjectionRequest): Promise<TabProjectionRead> {
    const first = await readProjectionRecordsInLane()
    if (first.kind !== "records") return first
    const session = await readSessionSnapshotInLane()
    if (session.kind !== "memory") return session
    const projection = projectTabStorage({
      records: first.records,
      request,
      memory: session.memory,
      pickerSortAZ: first.device.pickerSortAZ,
      newPlaylistVisibility: first.device.newPlaylistVisibility,
      recentAdds: first.device.recentAdds
    })
    const latest = await readProjectionRecordsInLane()
    if (latest.kind !== "records") return latest
    const current = projectTabStorage({
      records: latest.records,
      request,
      memory: session.memory,
      pickerSortAZ: latest.device.pickerSortAZ,
      newPlaylistVisibility: latest.device.newPlaylistVisibility,
      recentAdds: latest.device.recentAdds
    })
    if (!isJsonValue(projection) || !isJsonValue(current) || !sameSyncJson(projection, current)) return { kind: "unavailable", reason: "stale" }
    return { kind: "projection", projection: current }
  }
  async function changeSessionInLane(change: SessionChange): Promise<SessionWrite> {
    const blocked = sessionUnavailable()
    if (blocked || !owner.ownerSession) return blocked ?? { kind: "unavailable", reason: "session-host" }
    await owner.guardedLocal.get([pendingAccountRemovalKey])
    const stopped = sessionUnavailable()
    if (stopped) return stopped
    const revision = owner.sessionRevisionView()
    if (!change.edits.every(edit => sessionAccountCurrent(change.revision, revision, sessionEditAccount(edit)))) return { kind: "unavailable", reason: "revision" }
    let before
    try {
      before = await owner.ownerSession.get()
    } catch {
      return sessionUnavailable() ?? { kind: "unavailable", reason: "stale" }
    }
    const plan = planSessionChange(before, change)
    if (!plan) return { kind: "unavailable", reason: "session-layout" }
    let rejected: { error: unknown } | undefined
    try {
      if (Object.keys(plan.items).length) await owner.ownerSession.set(plan.items)
      if (plan.remove.length) await owner.ownerSession.remove(plan.remove)
    } catch (error) {
      rejected = { error }
    }
    let after
    try {
      after = await owner.ownerSession.get()
    } catch (error) {
      halt()
      return { kind: "unconfirmed", cause: { kind: "read-failed", error } }
    }
    const applied = isJsonValue(after) && sameSyncJson(after, plan.expected)
    if (rejected) {
      if (applied) halt()
      else if (!isJsonValue(after) || !isJsonValue(before) || !sameSyncJson(after, before)) {
        halt()
        return { kind: "unconfirmed", cause: { kind: "readback" } }
      }
      return { kind: "failed", applied, error: rejected.error }
    }
    const memory = applied ? parseSessionMemory(after) : undefined
    if (!memory) {
      halt()
      return { kind: "unconfirmed", cause: { kind: "readback" } }
    }
    const previous = parseSessionMemory(before)
    if (previous) {
      if (previous.paused !== memory.paused) owner.emitView({ kind: "pause-changed" })
      const accounts = new Set(change.edits.flatMap(edit => (edit.kind === "skip" || edit.kind === "unskip" ? [edit.acct] : [])))
      for (const acct of accounts) {
        const entries = (rows: typeof memory.skips) => [...(rows.get(acct) ?? [])].sort(([left], [right]) => left.localeCompare(right))
        if (!owner.sameViewValue(entries(previous.skips), entries(memory.skips))) owner.emitView({ kind: "skips-changed", acct, scope: "normal" })
      }
    }
    return { kind: "committed", memory, revision: owner.sessionRevisionView(), sequence: ++sessionSequence }
    function halt() {
      owner.ownerState.claimConfirmation = "unconfirmed"
      owner.deactivate("stopped")
    }
  }
  const writer: Pick<
    LocalFilterWriter,
    | "seeAccountLabel"
    | "completeAccountLabel"
    | "readPlaylistCache"
    | "absorbPlaylistCache"
    | "discardUnclaimed"
    | "loadProgress"
    | "saveProgress"
    | "readTabProjection"
    | "readLastAccount"
    | "readSession"
    | "changeSession"
    | "markPlaylists"
  > = {
    seeAccountLabel(request) {
      if (request.private !== false) return Promise.resolve({ kind: "refused", reason: "private" })
      if (!isAccountKey(request.acct) || !Number.isSafeInteger(request.at) || request.at < 0) return Promise.resolve({ kind: "refused", reason: "invalid" })
      const captured = { ...request }
      return owner.ownerEnqueue(() => seeAccountLabelInLane(captured))
    },
    completeAccountLabel(capture, input) {
      const captured = { acct: input.acct, label: structuredClone(input.label) }
      return owner.ownerEnqueue(() => completeAccountLabelInLane(capture, captured))
    },
    readPlaylistCache(request) {
      if (!isAccountKey(request.acct) || typeof request.private !== "boolean") return Promise.resolve({ kind: "invalid", part: "request" })
      const captured = { acct: request.acct, private: request.private }
      return owner.ownerEnqueue(() => readPlaylistCacheInLane(captured))
    },
    absorbPlaylistCache(capture, input) {
      const requested = structuredClone(input)
      return owner.ownerEnqueue(async () => {
        const write = await absorbPlaylistCacheInLane(capture, requested)
        try {
          await clearListedMissing(requested, write)
        } catch {}
        return write
      })
    },
    discardUnclaimed(origin) {
      if (!agreementOrigin(origin)) return Promise.resolve({ kind: "refused", reason: "invalid" })
      return owner.ownerEnqueue(async (): Promise<UnclaimedDiscard> => {
        const read = await readProgressRecordsInLane(["unclaimed"])
        if (read.kind !== "records") return read
        let stored
        try {
          stored = readStoredUnclaimed(read.records.unclaimed)
        } catch {
          stored = { kind: "pending" } as const
        }
        if (stored.kind !== "pending") return { kind: "absent" }
        try {
          await owner.removalLocal.set({ unclaimed: null })
        } catch {
          return { kind: "failed", stage: "set" }
        }
        return { kind: "discarded" }
      })
    },
    loadProgress(request) {
      const captured = progressRequest(request)
      if (!captured) return Promise.resolve({ kind: "refused", reason: "invalid" })
      if (captured.private) return Promise.resolve({ kind: "refused", reason: "private" })
      return owner.ownerEnqueue(() => loadProgressInLane(captured))
    },
    saveProgress(request) {
      const captured = progressRequest(request)
      const len = request.len,
        parts = progressParts(request.parts)
      if (!captured || typeof len !== "number" || !Number.isFinite(len) || len <= 0 || !parts) return Promise.resolve({ kind: "refused", reason: "invalid" })
      if (captured.private) return Promise.resolve({ kind: "refused", reason: "private" })
      return owner.ownerEnqueue(() => saveProgressInLane({ ...captured, len, parts }))
    },
    readTabProjection(request) {
      const blocked = projectionUnavailable()
      if (blocked) return Promise.resolve(blocked)
      if (!isTabProjectionRequest(request)) return Promise.resolve({ kind: "invalid", part: "request" })
      const captured: TabProjectionRequest = { private: request.private, account: { ...request.account } }
      return owner.ownerEnqueue(() => readTabProjectionInLane(captured))
    },
    readLastAccount(scope) {
      const blocked = projectionUnavailable()
      if (blocked) return Promise.resolve(blocked)
      if (!isNormalWindowRouting(scope)) return Promise.resolve({ kind: "invalid", part: "request" })
      return owner.ownerEnqueue(async () => {
        const read = await readProjectionRecordsInLane()
        return read.kind === "records" ? projectLastAccount(read.records, read.device.lastAccount) : read
      })
    },
    readSession() {
      const blocked = sessionUnavailable()
      return blocked ? Promise.resolve(blocked) : owner.ownerEnqueue(readSessionInLane)
    },
    changeSession(change) {
      const blocked = sessionUnavailable()
      if (blocked) return Promise.resolve(blocked)
      const requested: SessionChange = { revision: { reset: change.revision.reset, accounts: new Map(change.revision.accounts) }, now: change.now, edits: [change.edits[0], ...change.edits.slice(1)] }
      return owner.ownerEnqueue(() => changeSessionInLane(requested))
    },
    markPlaylists(request) {
      if (owner.ownerDisposed()) return Promise.resolve({ kind: "unavailable", reason: "disposed" })
      const requested = parseSetupMarkRequest(request)
      if (!requested) return Promise.resolve({ kind: "result", result: { refused: "invalid" } })
      if (requested.private) return Promise.resolve({ kind: "result", result: { refused: "private" } })
      return owner.ownerEnqueue(() => markPlaylistsInLane(requested.acct, requested.marks))
    }
  }
  return { noticeUnavailable, setupUnavailable, writer }
}
