import { keySettingsProgressKey, readKeySettingsProgress } from "./key-settings-progress"
import { isKeySettingChange } from "../../shared/contracts/key-settings"
import { executeFeatureSetting } from "./feature-settings-execution"
import { isFeatureSettingChange } from "../../shared/contracts/shared-settings"
import { readSettingsFile, checkSettingsFile, settingsFileWindow, type SettingsFileOwner, type SettingsFileUnavailable } from "./settings-file-read"
import { STORAGE_SCHEMA_VERSION } from "../../shared/model"
import { pendingSyncJoinKey, readSyncJoinCheckpoint } from "./sync-join-persistence"
import { agreementOrigin } from "./consent-agreement"
import type { JsonObject } from "../../shared/contracts/json"
import { executeDeviceSetting } from "./device-setting"
import { executeUpgradeNoteFlag } from "./upgrade-note-flag"
import type { DeviceSettingChange } from "../../shared/contracts/ui-pages"
import { sameSyncJson } from "./sync-write-admission"
import { readSettingsView } from "../../shared/model/settings-view"
import { executeSharedSetting } from "./shared-setting-execution"
import { receivedResetKey } from "./sync-reset-receive"
import { pendingAccountRemovalKey } from "./account-removal-record"
import { consentJobsKey } from "./consent-jobs"
import { classifyConsentWork } from "./consent-work"
import { authority, repairedHistory, type SyncEvent, type Owner } from "./owner-coordinator"
import type { SettingsRead, LocalFilterWriter } from "./local-filter-writer"
import { isJsonObject } from "../../shared/contracts/json"

// The page contract validates this too; the owner checks it again without importing the page contract's closure.
function deviceSettingChange(raw: unknown): raw is DeviceSettingChange {
  if (!isJsonObject(raw) || Object.keys(raw).length !== 2) return false
  return raw.field === "newPlaylistVisibility"
    ? raw.value === "PRIVATE" || raw.value === "UNLISTED" || raw.value === "PUBLIC"
    : (raw.field === "recentAdds" || raw.field === "detailedLog" || raw.field === "pickerSortAZ") && typeof raw.value === "boolean"
}

/** Settings: the settings file import and export, the settings read, and the key, feature, shared and device setting edits. */
export function createOwnerSettings(owner: Owner) {
  const { importExecution } = owner

  function settingsFileUnavailable(): SettingsFileUnavailable | undefined {
    if (owner.ownerDisposed()) return { kind: "unavailable", reason: "disposed" }
    if (owner.ownerAccess.pending()) return { kind: "unavailable", reason: "pending-recovery" }
    if (owner.ownerState.claimConfirmation === "unconfirmed" || owner.ownerState.canonicalOwner.kind === "lost") return { kind: "unavailable", reason: "stale" }
    if (owner.ownerState.initialization === "newer-layout") return { kind: "unavailable", reason: "newer-layout" }
    if (
      owner.ownerAccess.joinHeld ||
      owner.ownerState.initialization === "pending-join" ||
      owner.ownerState.initialization === "interim-held" ||
      (owner.ownerState.canonicalOwner.kind === "active" && (owner.ownerAccess.protocolHeld || owner.ownerState.canonicalOwner.checkpoint.pending.kind !== "none"))
    )
      return { kind: "unavailable", reason: "pending-recovery" }
    if (owner.ownerState.writerLifetime.kind === "stopped") return { kind: "unavailable", reason: "stale" }
    if (owner.ownerState.initialization !== "ok" && owner.ownerState.initialization !== "consent-held") return { kind: "unavailable", reason: "startup" }
  }

  function readSettingsFileInLane(): ReturnType<SettingsFileOwner["exportSettings"]> {
    let binding: JsonObject | undefined
    return readSettingsFile({
      local: owner.rawLocal,
      unavailable: settingsFileUnavailable,
      unavailableRecords(records) {
        if (!isJsonObject(records)) return { kind: "unavailable", reason: "invalid-document" }
        if (
          owner.retainedHold(records) ||
          owner.ownerAccess.pending() ||
          Object.hasOwn(records, receivedResetKey) ||
          Object.hasOwn(records, pendingAccountRemovalKey) ||
          ((owner.ownerAccess.protocolHeld || Object.hasOwn(records, consentJobsKey)) && classifyConsentWork(records).length > 0)
        )
          return { kind: "unavailable", reason: "pending-recovery" }
        const join = readSyncJoinCheckpoint(records[pendingSyncJoinKey])
        if (join.kind !== "absent" && !(join.kind === "valid" && join.checkpoint.phase === "off")) return { kind: "unavailable", reason: "pending-recovery" }
        const current = { device: records.device ?? null, consent: records["consent:state"] ?? null }
        if (binding && !sameSyncJson(binding, current)) return { kind: "unavailable", reason: "stale" }
        binding = structuredClone(current)
      }
    })
  }
  const writer: Pick<
    LocalFilterWriter,
    | "prepareSettingsImport"
    | "importSettings"
    | "resumeSettingsImport"
    | "exportSettings"
    | "importCheck"
    | "markUpgradeNote"
    | "changeDeviceSetting"
    | "read"
    | "changeKeySetting"
    | "changeFeatureSetting"
    | "changeSharedSetting"
  > = {
    prepareSettingsImport(origin, text) {
      if (!agreementOrigin(origin) || origin.incognito) return Promise.resolve({ kind: "refused", reason: origin?.incognito ? "private" : "origin" })
      const caller = structuredClone(origin)
      return owner.ownerEnqueue(async () => {
        if (owner.ownerState.initialization !== "ok") return { kind: "unavailable", reason: "startup" }
        return importExecution ? owner.importTask(() => importExecution.prepare(caller, text)) : { kind: "unavailable", reason: "cleanup-host" }
      })
    },
    importSettings(origin, input) {
      if (!agreementOrigin(origin) || origin.incognito) return Promise.resolve({ kind: "refused", reason: origin?.incognito ? "private" : "origin" })
      const caller = structuredClone(origin),
        requested = input && { confirmation: input.confirmation, replace: input.replace }
      return owner.ownerEnqueue(async () => {
        if (owner.ownerState.initialization !== "ok") return { kind: "unavailable", reason: "startup" }
        return importExecution ? owner.importTask(() => importExecution.confirm(caller, requested)) : { kind: "unavailable", reason: "cleanup-host" }
      })
    },
    resumeSettingsImport(origin) {
      if (!agreementOrigin(origin) || origin.incognito) return Promise.resolve({ kind: "refused", reason: origin?.incognito ? "private" : "origin" })
      return owner.ownerEnqueue(owner.resumeImportInLane)
    },
    exportSettings(origin) {
      if (settingsFileWindow(origin) === "unavailable") return Promise.resolve({ kind: "unavailable", reason: "origin" })
      return owner.ownerEnqueue(readSettingsFileInLane)
    },
    importCheck(origin, text) {
      const window = settingsFileWindow(origin)
      if (window !== "normal") return Promise.resolve(checkSettingsFile(window, undefined))
      return owner.ownerEnqueue(async () => {
        const plan = checkSettingsFile(window, text, settingsFileUnavailable())
        if (plan.kind !== "import-plan") return plan
        const current = await readSettingsFileInLane()
        return current.kind === "source" ? plan : current
      })
    },
    markUpgradeNote(flag) {
      if (flag !== "opened" && flag !== "seen" && flag !== "reopened") return Promise.resolve("unavailable")
      return owner.ownerEnqueue(async () =>
        owner.ownerState.initialization !== "ok" || owner.ownerState.claimConfirmation === "unconfirmed"
          ? "unavailable"
          : executeUpgradeNoteFlag({ local: owner.guardedLocal, flag, isStopped: owner.ownerDisposed })
      )
    },
    changeDeviceSetting(origin, change) {
      if (!isJsonObject(origin) || origin.kind !== "ui" || typeof origin.incognito !== "boolean" || !deviceSettingChange(change)) return Promise.resolve({ kind: "refused", reason: "invalid" })
      // The last visibility belongs to a normal window, as the picker's private rule says (UI-PICK-10).
      if (origin.incognito && change.field === "newPlaylistVisibility") return Promise.resolve({ kind: "refused", reason: "private" })
      const requested = structuredClone(change)
      return owner.ownerEnqueue(async () =>
        owner.ownerState.initialization !== "ok" || owner.ownerState.claimConfirmation === "unconfirmed"
          ? { kind: "refused", reason: "unavailable" }
          : executeDeviceSetting({ local: owner.guardedLocal, change: requested, isStopped: owner.ownerDisposed })
      )
    },
    read(_view) {
      const unavailable = (): SettingsRead | undefined =>
        owner.ownerAccess.pending("feature")
          ? { kind: "unavailable", reason: "consent-held" }
          : owner.ownerDisposed()
            ? { kind: "unavailable", reason: "disposed" }
            : owner.ownerState.initialization !== "ok"
              ? { kind: "unavailable", reason: owner.ownerAccess.protocolHeld ? "consent-held" : owner.ownerState.initialization === "newer-layout" ? "newer-layout" : "startup" }
              : owner.ownerState.claimConfirmation === "unconfirmed"
                ? { kind: "unavailable", reason: "stale" }
                : undefined
      const blocked = unavailable()
      if (blocked) return Promise.resolve(blocked)
      return owner.ownerEnqueue(async () => {
        const blocked = unavailable()
        if (blocked) return blocked
        const records = await owner.guardedLocal.get(["schema", "doc:settings"])
        const stale = unavailable()
        if (stale) return stale
        if (typeof records.schema === "number" && Number.isSafeInteger(records.schema) && records.schema > STORAGE_SCHEMA_VERSION) return { kind: "unavailable", reason: "newer-layout" }
        if (records.schema !== STORAGE_SCHEMA_VERSION) return { kind: "unavailable", reason: "startup" }
        return readSettingsView(records["doc:settings"])
      })
    },
    async changeKeySetting(origin, change, principal) {
      if (!agreementOrigin(origin) || !isKeySettingChange(change)) return { kind: "refused", reason: "invalid" }
      const requested = structuredClone(change)
      return owner.ownerEnqueue(async () => {
        if (
          owner.ownerDisposed() ||
          !owner.ownerState.keyExecution ||
          owner.ownerState.initialization !== "ok" ||
          owner.ownerAccess.protocolHeld ||
          owner.ownerAccess.pending() ||
          owner.ownerState.claimConfirmation === "unconfirmed"
        )
          return { kind: "refused", reason: "unavailable" }
        owner.ownerAccess.enter("key")
        try {
          const result = await owner.ownerState.keyExecution.change(requested, principal)
          const after = await owner.ownerStorage.get(null)
          owner.ownerAccess.recognize(after)
          if (result.uncertain || owner.ownerAccess.pending("key")) {
            owner.ownerState.keyExecution.revoke()
            owner.cancelTicket()
            owner.revokeViews()
            if (!owner.ownerAccess.pending("key")) {
              owner.ownerState.claimConfirmation = "unconfirmed"
              owner.deactivate("stopped")
            }
          }
          if (result.settingsChanged) {
            owner.emitSettings("local")
            for (const acct of result.accounts) owner.ownerEmit({ kind: "setup-changed", source: "local", acct })
            owner.ownerState.quietUntil = owner.ownerDeps.syncClock.now() + 2000
            const event = owner.ownerCommands.flush.ingress("edit")
            if (owner.ownerState.writerLifetime.kind === "active") owner.ownerCommands.receive.armReceive(Math.max(owner.ownerState.quietUntil, owner.mutationPace.nextInvocation), event)
          }
          return result.answer
        } catch {
          owner.ownerState.keyExecution.revoke()
          owner.ownerState.claimConfirmation = "unconfirmed"
          owner.deactivate("stopped")
          return { kind: "refused", reason: "unconfirmed" }
        } finally {
          owner.ownerAccess.leave("key")
        }
      })
    },
    async changeFeatureSetting(origin, change) {
      if (owner.ownerDisposed()) return { kind: "unavailable", reason: "disposed" }
      if (!agreementOrigin(origin) || !isFeatureSettingChange(change)) return { kind: "refused", reason: "invalid" }
      const requested = structuredClone(change)
      return owner.ownerEnqueue(async () => {
        if (owner.ownerDisposed()) return { kind: "unavailable", reason: "disposed" }
        if (owner.ownerState.initialization !== "ok" || owner.ownerAccess.protocolHeld || owner.ownerAccess.pending())
          return { kind: "unavailable", reason: owner.ownerState.initialization === "newer-layout" ? "newer-layout" : "startup" }
        if (owner.ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "stale" }
        owner.ownerAccess.enter("feature")
        try {
          const keyRecord = readKeySettingsProgress((await owner.guardedLocal.get([keySettingsProgressKey]))[keySettingsProgressKey])
          const retired = new Set<string>(keyRecord.kind === "valid" ? keyRecord.record.retired : [])
          const allocate = owner.ownerDeps.allocateShortcut ?? (() => crypto.randomUUID().replaceAll("-", "").slice(0, 6))
          const allocateUnretired = () => {
            for (let attempt = 0; attempt < 32; attempt++) {
              const id = allocate()
              if (!retired.has(id)) return id
            }
            return ""
          }
          const result = await executeFeatureSetting(
            {
              local: owner.guardedLocal,
              sync: owner.ownerSync,
              authority: records => (owner.retainedHold(records) ? { kind: "unavailable", reason: "startup" } : authority(records)),
              repairHistory: repairedHistory,
              disposed: owner.ownerDisposed,
              now: owner.ownerDeps.now,
              generation: owner.ownerDeps.generation,
              access: owner.ownerDeps.featureAccess,
              allocateShortcut: allocateUnretired
            },
            requested
          )
          const after = await owner.ownerStorage.get(null)
          owner.ownerAccess.recognize(after)
          if (result.kind === "unconfirmed" || (result.kind === "failed" && result.stage === "set")) {
            owner.cancelTicket()
            owner.revokeViews()
            if (!owner.ownerAccess.pending("feature")) {
              owner.ownerState.claimConfirmation = "unconfirmed"
              owner.deactivate("stopped")
            }
          }
          if (result.kind === "committed" || (result.kind === "permission-release-unconfirmed" && result.settingsChanged)) {
            owner.emitSettings("local")
            owner.ownerState.quietUntil = owner.ownerDeps.syncClock.now() + 2000
            const event = owner.ownerCommands.flush.ingress("edit")
            if (owner.ownerState.writerLifetime.kind === "active") owner.ownerCommands.receive.armReceive(Math.max(owner.ownerState.quietUntil, owner.mutationPace.nextInvocation), event)
          }
          return result
        } catch (error) {
          owner.ownerState.claimConfirmation = "unconfirmed"
          owner.deactivate("stopped")
          return { kind: "unconfirmed", cause: { kind: "read-failed", error } }
        } finally {
          owner.ownerAccess.leave("feature")
        }
      })
    },
    async changeSharedSetting(origin, change) {
      if (owner.ownerDisposed()) return { kind: "unavailable", reason: "disposed" }
      if (owner.ownerState.initialization !== "ok") return { kind: "unavailable", reason: owner.ownerState.initialization === "newer-layout" ? "newer-layout" : "startup" }
      if (owner.ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "stale" }
      if (origin.kind !== "ui" || !Number.isInteger(origin.windowId) || origin.windowId < 0 || typeof origin.incognito !== "boolean") return { kind: "result", result: { refused: "invalid" } }
      const requested = { ...change }
      const arrivalEpoch = owner.ownerState.ownerEpoch
      const arrival = owner.ownerState.writerLifetime.kind === "active" ? owner.ownerCommands.flush.flushClock() : undefined
      return owner.ownerEnqueue(async () => {
        if (owner.ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "stale" }
        const result = await executeSharedSetting(
          {
            local: owner.guardedLocal,
            sync: owner.ownerSync,
            authority: records => (owner.retainedHold(records) ? { kind: "unavailable", reason: "startup" } : authority(records)),
            repairHistory: repairedHistory,
            disposed: owner.ownerDisposed,
            now: owner.ownerDeps.now,
            generation: owner.ownerDeps.generation
          },
          requested
        )
        if (result.kind === "unconfirmed" || (result.kind === "failed" && result.stage === "set")) {
          owner.ownerState.claimConfirmation = "unconfirmed"
          owner.deactivate("stopped")
        }
        if (result.kind === "committed") {
          owner.emitSettings("local")
          owner.ownerState.quietUntil = owner.ownerDeps.syncClock.now() + 2000
          if (owner.ownerState.writerLifetime.kind === "active") {
            const event: SyncEvent | undefined = arrival ? { kind: "edit", ...arrival, epoch: arrivalEpoch } : undefined
            owner.ownerCommands.receive.armReceive(Math.max(owner.ownerState.quietUntil, owner.mutationPace.nextInvocation), event)
          }
        }
        return result
      })
    }
  }
  return { writer }
}
