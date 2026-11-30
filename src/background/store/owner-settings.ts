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
import { isJsonObject, authority, repairedHistory, type SyncEvent, type Owner } from "./owner-coordinator"
import type { SettingsRead, LocalFilterWriter } from "./local-filter-writer"

// The page contract validates this too; the owner checks it again without importing the page contract's closure.
function deviceSettingChange(raw: unknown): raw is DeviceSettingChange {
  if (!isJsonObject(raw) || Object.keys(raw).length !== 2) return false
  return raw.field === "newPlaylistVisibility"
    ? raw.value === "PRIVATE" || raw.value === "UNLISTED" || raw.value === "PUBLIC"
    : (raw.field === "recentAdds" || raw.field === "detailedLog" || raw.field === "pickerSortAZ") && typeof raw.value === "boolean"
}

/** Settings: the settings file import and export, the settings read, and the key, feature, shared and device setting edits. */
export function createOwnerSettings(owner: Owner) {
  const {
    deps,
    ownerState,
    commands,
    ownerAccess,
    storage,
    sync,
    rawLocal,
    retainedHold,
    mutationPace,
    importExecution,
    importTask,
    resumeImportInLane,
    guardedLocal,
    enqueue,
    emitSettings,
    revokeViews,
    emit,
    cancelTicket,
    deactivate,
    disposed
  } = owner

  function settingsFileUnavailable(): SettingsFileUnavailable | undefined {
    if (disposed()) return { kind: "unavailable", reason: "disposed" }
    if (ownerAccess.pending()) return { kind: "unavailable", reason: "pending-recovery" }
    if (ownerState.claimConfirmation === "unconfirmed" || ownerState.canonical.kind === "lost") return { kind: "unavailable", reason: "stale" }
    if (ownerState.initialization === "newer-layout") return { kind: "unavailable", reason: "newer-layout" }
    if (
      ownerAccess.joinHeld ||
      ownerState.initialization === "pending-join" ||
      ownerState.initialization === "interim-held" ||
      (ownerState.canonical.kind === "active" && (ownerAccess.protocolHeld || ownerState.canonical.checkpoint.pending.kind !== "none"))
    )
      return { kind: "unavailable", reason: "pending-recovery" }
    if (ownerState.lifetime.kind === "stopped") return { kind: "unavailable", reason: "stale" }
    if (ownerState.initialization !== "ok" && ownerState.initialization !== "consent-held") return { kind: "unavailable", reason: "startup" }
  }

  function readSettingsFileInLane(): ReturnType<SettingsFileOwner["exportSettings"]> {
    let binding: JsonObject | undefined
    return readSettingsFile({
      local: rawLocal,
      unavailable: settingsFileUnavailable,
      unavailableRecords(records) {
        if (!isJsonObject(records)) return { kind: "unavailable", reason: "invalid-document" }
        if (
          retainedHold(records) ||
          ownerAccess.pending() ||
          Object.hasOwn(records, receivedResetKey) ||
          Object.hasOwn(records, pendingAccountRemovalKey) ||
          ((ownerAccess.protocolHeld || Object.hasOwn(records, consentJobsKey)) && classifyConsentWork(records).length > 0)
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
      return enqueue(async () => {
        if (ownerState.initialization !== "ok") return { kind: "unavailable", reason: "startup" }
        return importExecution ? importTask(() => importExecution.prepare(caller, text)) : { kind: "unavailable", reason: "cleanup-host" }
      })
    },
    importSettings(origin, input) {
      if (!agreementOrigin(origin) || origin.incognito) return Promise.resolve({ kind: "refused", reason: origin?.incognito ? "private" : "origin" })
      const caller = structuredClone(origin),
        requested = input && { confirmation: input.confirmation, replace: input.replace }
      return enqueue(async () => {
        if (ownerState.initialization !== "ok") return { kind: "unavailable", reason: "startup" }
        return importExecution ? importTask(() => importExecution.confirm(caller, requested)) : { kind: "unavailable", reason: "cleanup-host" }
      })
    },
    resumeSettingsImport(origin) {
      if (!agreementOrigin(origin) || origin.incognito) return Promise.resolve({ kind: "refused", reason: origin?.incognito ? "private" : "origin" })
      return enqueue(resumeImportInLane)
    },
    exportSettings(origin) {
      if (settingsFileWindow(origin) === "unavailable") return Promise.resolve({ kind: "unavailable", reason: "origin" })
      return enqueue(readSettingsFileInLane)
    },
    importCheck(origin, text) {
      const window = settingsFileWindow(origin)
      if (window !== "normal") return Promise.resolve(checkSettingsFile(window, undefined))
      return enqueue(async () => {
        const plan = checkSettingsFile(window, text, settingsFileUnavailable())
        if (plan.kind !== "import-plan") return plan
        const current = await readSettingsFileInLane()
        return current.kind === "source" ? plan : current
      })
    },
    markUpgradeNote(flag) {
      if (flag !== "opened" && flag !== "seen" && flag !== "reopened") return Promise.resolve("unavailable")
      return enqueue(async () =>
        ownerState.initialization !== "ok" || ownerState.claimConfirmation === "unconfirmed" ? "unavailable" : executeUpgradeNoteFlag({ local: guardedLocal, flag, isStopped: disposed })
      )
    },
    changeDeviceSetting(origin, change) {
      if (!isJsonObject(origin) || origin.kind !== "ui" || typeof origin.incognito !== "boolean" || !deviceSettingChange(change)) return Promise.resolve({ kind: "refused", reason: "invalid" })
      // The last visibility belongs to a normal window, as the picker's private rule says (UI-PICK-10).
      if (origin.incognito && change.field === "newPlaylistVisibility") return Promise.resolve({ kind: "refused", reason: "private" })
      const requested = structuredClone(change)
      return enqueue(async () =>
        ownerState.initialization !== "ok" || ownerState.claimConfirmation === "unconfirmed"
          ? { kind: "refused", reason: "unavailable" }
          : executeDeviceSetting({ local: guardedLocal, change: requested, isStopped: disposed })
      )
    },
    read(_view) {
      const unavailable = (): SettingsRead | undefined =>
        ownerAccess.pending("feature")
          ? { kind: "unavailable", reason: "consent-held" }
          : disposed()
            ? { kind: "unavailable", reason: "disposed" }
            : ownerState.initialization !== "ok"
              ? { kind: "unavailable", reason: ownerAccess.protocolHeld ? "consent-held" : ownerState.initialization === "newer-layout" ? "newer-layout" : "startup" }
              : ownerState.claimConfirmation === "unconfirmed"
                ? { kind: "unavailable", reason: "stale" }
                : undefined
      const blocked = unavailable()
      if (blocked) return Promise.resolve(blocked)
      return enqueue(async () => {
        const blocked = unavailable()
        if (blocked) return blocked
        const records = await guardedLocal.get(["schema", "doc:settings"])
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
      return enqueue(async () => {
        if (disposed() || !ownerState.keyExecution || ownerState.initialization !== "ok" || ownerAccess.protocolHeld || ownerAccess.pending() || ownerState.claimConfirmation === "unconfirmed")
          return { kind: "refused", reason: "unavailable" }
        ownerAccess.enter("key")
        try {
          const result = await ownerState.keyExecution.change(requested, principal)
          const after = await storage.get(null)
          ownerAccess.recognize(after)
          if (result.uncertain || ownerAccess.pending("key")) {
            ownerState.keyExecution.revoke()
            cancelTicket()
            revokeViews()
            if (!ownerAccess.pending("key")) {
              ownerState.claimConfirmation = "unconfirmed"
              deactivate("stopped")
            }
          }
          if (result.settingsChanged) {
            emitSettings("local")
            for (const acct of result.accounts) emit({ kind: "setup-changed", source: "local", acct })
            ownerState.quietUntil = deps.syncClock.now() + 2000
            const event = commands.flush.ingress("edit")
            if (ownerState.lifetime.kind === "active") commands.receive.arm(Math.max(ownerState.quietUntil, mutationPace.nextInvocation), event)
          }
          return result.answer
        } catch {
          ownerState.keyExecution.revoke()
          ownerState.claimConfirmation = "unconfirmed"
          deactivate("stopped")
          return { kind: "refused", reason: "unconfirmed" }
        } finally {
          ownerAccess.leave("key")
        }
      })
    },
    async changeFeatureSetting(origin, change) {
      if (disposed()) return { kind: "unavailable", reason: "disposed" }
      if (!agreementOrigin(origin) || !isFeatureSettingChange(change)) return { kind: "refused", reason: "invalid" }
      const requested = structuredClone(change)
      return enqueue(async () => {
        if (disposed()) return { kind: "unavailable", reason: "disposed" }
        if (ownerState.initialization !== "ok" || ownerAccess.protocolHeld || ownerAccess.pending())
          return { kind: "unavailable", reason: ownerState.initialization === "newer-layout" ? "newer-layout" : "startup" }
        if (ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "stale" }
        ownerAccess.enter("feature")
        try {
          const keyRecord = readKeySettingsProgress((await guardedLocal.get([keySettingsProgressKey]))[keySettingsProgressKey])
          const retired = new Set<string>(keyRecord.kind === "valid" ? keyRecord.record.retired : [])
          const allocate = deps.allocateShortcut ?? (() => crypto.randomUUID().replaceAll("-", "").slice(0, 6))
          const allocateUnretired = () => {
            for (let attempt = 0; attempt < 32; attempt++) {
              const id = allocate()
              if (!retired.has(id)) return id
            }
            return ""
          }
          const result = await executeFeatureSetting(
            {
              local: guardedLocal,
              sync,
              authority: records => (retainedHold(records) ? { kind: "unavailable", reason: "startup" } : authority(records)),
              repairHistory: repairedHistory,
              disposed,
              now: deps.now,
              generation: deps.generation,
              access: deps.featureAccess,
              allocateShortcut: allocateUnretired
            },
            requested
          )
          const after = await storage.get(null)
          ownerAccess.recognize(after)
          if (result.kind === "unconfirmed" || (result.kind === "failed" && result.stage === "set")) {
            cancelTicket()
            revokeViews()
            if (!ownerAccess.pending("feature")) {
              ownerState.claimConfirmation = "unconfirmed"
              deactivate("stopped")
            }
          }
          if (result.kind === "committed" || (result.kind === "permission-release-unconfirmed" && result.settingsChanged)) {
            emitSettings("local")
            ownerState.quietUntil = deps.syncClock.now() + 2000
            const event = commands.flush.ingress("edit")
            if (ownerState.lifetime.kind === "active") commands.receive.arm(Math.max(ownerState.quietUntil, mutationPace.nextInvocation), event)
          }
          return result
        } catch (error) {
          ownerState.claimConfirmation = "unconfirmed"
          deactivate("stopped")
          return { kind: "unconfirmed", cause: { kind: "read-failed", error } }
        } finally {
          ownerAccess.leave("feature")
        }
      })
    },
    async changeSharedSetting(origin, change) {
      if (disposed()) return { kind: "unavailable", reason: "disposed" }
      if (ownerState.initialization !== "ok") return { kind: "unavailable", reason: ownerState.initialization === "newer-layout" ? "newer-layout" : "startup" }
      if (ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "stale" }
      if (origin.kind !== "ui" || !Number.isInteger(origin.windowId) || origin.windowId < 0 || typeof origin.incognito !== "boolean") return { kind: "result", result: { refused: "invalid" } }
      const requested = { ...change }
      const arrivalEpoch = ownerState.epoch
      const arrival = ownerState.lifetime.kind === "active" ? commands.flush.clock() : undefined
      return enqueue(async () => {
        if (ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "stale" }
        const result = await executeSharedSetting(
          {
            local: guardedLocal,
            sync: sync,
            authority: records => (retainedHold(records) ? { kind: "unavailable", reason: "startup" } : authority(records)),
            repairHistory: repairedHistory,
            disposed,
            now: deps.now,
            generation: deps.generation
          },
          requested
        )
        if (result.kind === "unconfirmed" || (result.kind === "failed" && result.stage === "set")) {
          ownerState.claimConfirmation = "unconfirmed"
          deactivate("stopped")
        }
        if (result.kind === "committed") {
          emitSettings("local")
          ownerState.quietUntil = deps.syncClock.now() + 2000
          if (ownerState.lifetime.kind === "active") {
            const event: SyncEvent | undefined = arrival ? { kind: "edit", ...arrival, epoch: arrivalEpoch } : undefined
            commands.receive.arm(Math.max(ownerState.quietUntil, mutationPace.nextInvocation), event)
          }
        }
        return result
      })
    }
  }
  return { writer }
}
