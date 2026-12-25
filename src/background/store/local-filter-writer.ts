import type { KeySettingChange, KeySettingAnswer } from "../../shared/contracts/key-settings"
import type { FeatureSettingWriteResult } from "./feature-settings-execution"
import type { FeatureAccess } from "./feature-settings"
import type { FeatureSettingChange } from "../../shared/contracts/shared-settings"
import type { SettingsImportOwner, SettingsImportHost } from "./settings-import-execution"
import type { SettingsFileOwner } from "./settings-file-read"
import type { AccountLabelsOwner } from "./account-label"
import { STORAGE_SCHEMA_VERSION, parseDocumentKey, type AccountKey, type PlaylistId, type DocumentKey, type ClaimNotice } from "../../shared/model"
import type { PlaylistCacheOwner } from "./playlist-cache"
import type { HeldWorkRead, WithdrawnWorkReview, ExactRecoveryResult } from "./consent-recovery"
import type { InterimInstallationReview, InterimInstallationStatus, InterimInstallationResult } from "./interim-installation"
import type {
  RecoveryHost,
  RecoveryRead,
  RecoveryCapture,
  FilterReplacementConfirmation,
  RecoveryPreparation,
  PlaylistDestinationChoice,
  PlaylistRestorePreparation,
  RecoveryTransactionResult
} from "./interim-recovery-execution"
import type { RecoveryItemId } from "./interim-recovery-review"
import { pendingSyncJoinKey, readSyncJoinCheckpoint } from "./sync-join-persistence"
import type { SyncJoinHost, SyncJoinReview, SyncJoinOperation, SyncJoinResult, SyncJoinStatus, SyncJoinSide } from "./sync-join-execution"
import type { AgreementRead, AgreementInput, AgreementResult } from "./consent-agreement"
import { planLegacyStartup } from "./legacy-startup"
import { isJsonValue, type JsonValue, isJsonObject } from "../../shared/contracts/json"
import type { ChangeResult, Origin } from "../../shared/contracts/results"
import type { ChannelLabel, FilterSettingInput } from "./channel-filter-edit"
import type { UpgradeNoteFlag, UpgradeNoteFlagResult } from "./upgrade-note-flag"
import type { DeviceSettingAnswer, DeviceSettingChange } from "../../shared/contracts/ui-pages"
import type { SyncDocumentRecord } from "./sync-write-admission"
import type { ClaimHost, ClaimTransactionResult } from "./local-claim-writer"
import type { ProgressOwner } from "./progress"
import { executeLegacyStartup, type StartupExecutionResult } from "./legacy-execution"
import type { SettingsView, Snapshot } from "../../shared/model/settings-view"
import type { LocalSettingsWriteResult } from "./settings-transaction"
import type { SetupDestinationResult } from "./setup-edit-execution"
import type { AutoAddChoiceResult } from "./auto-add-choice"
import type { AutoAddReadChange, AutoAddReadAnswer, AutoAddChoiceChange } from "../../shared/contracts/auto-add-choice"
import type { AccountSetupRead, SetupDestinationChange, SetupEvent, SetupMarkRequest } from "./setup-edit"
import type { SharedSettingChange } from "./settings-edit"
import type { ClaimNoticeRead, ClaimNoticeAcknowledgement, NormalUiOrigin } from "./claim-notice"
import type { SessionChange, SessionRead, SessionWrite, SessionStorage } from "./session-memory"
import type { TabProjectionRequest, TabProjectionRead, TabProjectionUnavailable, TabProjectionInvalid, NormalWindowRouting, LastAccountRead } from "./tab-projection"
import type { AccountRemovalHost, RemovalConfirmation, RemovalPreparation, RemovalResult } from "./account-removal-execution"
import {
  classifyRetainedAuthority,
  coversArchivedSource,
  archivedKeys,
  type CanonicalAuthorityHost,
  type CanonicalOwnerCapability,
  type CanonicalAuthorityRead,
  type CanonicalAuthorityReview,
  type CanonicalAuthorityResult
} from "./interim-canonical-authority"
import type { SyncMutationPace } from "./sync-mutation-pacing"
import { receivedResetKey, type SyncResetReceiveHost, type ReceivedResetResult } from "./sync-reset-receive"
import { interimConversionKey, isInterimCanonicalKey, isInterimSourceKey, type StoreStartupHost } from "./interim-persistence"
import { archiveRetained, type RetainedCanonicalAuthorityV5 } from "./interim-recovery-record"
import { executeInterimRetention, type InterimRetentionResult, type InterimNoteRead } from "./interim-retention"
import { classifyConsentWork, type HeldJobSelection, type HeldWorkView } from "./consent-work"
import { hasInterimMarkers, createOwnerCoordinator, type OwnerCommands, type Owner } from "./owner-coordinator"
import { createOwnerRemoval } from "./owner-removal"
import { createOwnerSettings } from "./owner-settings"
import { createOwnerConsent } from "./owner-consent"
import { createOwnerFlush } from "./owner-flush"
import { createOwnerReceive } from "./owner-receive"
import { createOwnerFilters } from "./owner-filters"
import { createOwnerAccounts } from "./owner-accounts"
import { createOwnerSetup } from "./owner-setup"
import { createOwnerAgreement } from "./owner-agreement"
import { createOwnerInstallation } from "./owner-installation"
import { createOwnerJoin } from "./owner-join"
import { createOwnerAuthority } from "./owner-authority"
import { createOwnerRecovery } from "./owner-recovery"
import { sameJson } from "./sync-write-admission"

export type SettingsRead = SettingsView | { readonly kind: "unavailable"; readonly reason: "consent-held" | "startup" | "newer-layout" | "disposed" | "stale" }
export type SettingsEvent = { readonly kind: "settings-changed"; readonly source: "local" | "sync" }
export type ConfirmedViewChange =
  | SettingsEvent
  | SetupEvent
  | { readonly kind: "filter-changed"; readonly source: "local" | "sync"; readonly acct: AccountKey; readonly playlist: PlaylistId }
  | { readonly kind: "account-removed"; readonly source: "local" | "sync"; readonly acct: AccountKey }
  | { readonly kind: "pause-changed" }
  | { readonly kind: "skips-changed"; readonly acct: AccountKey; readonly scope: "normal" }
export type SetupRead = AccountSetupRead | { readonly kind: "unavailable"; readonly reason: "consent-held" | "startup" | "newer-layout" | "disposed" | "stale" }

export type UiOrigin = Extract<Origin, { kind: "ui" }>

export type LocalFilterChange = {
  readonly acct: AccountKey
  readonly playlist: PlaylistId
  readonly desired: FilterSettingInput["desired"]
} & ({ readonly clearListedChannels: "not-confirmed" } | { readonly clearListedChannels: "confirmed"; readonly expectedGeneration: string | null })

/** Lists or unlists one channel (YT-CF-14, YT-CF-15). Confirming a switch to the other mode names the filter's generation, as a mode switch does. */
export type FilterChannelChange = {
  readonly acct: AccountKey
  readonly playlist: PlaylistId
  readonly channel: ChannelLabel
  readonly action: "list" | "unlist"
  readonly mode: "allow" | "deny" | null
} & ({ readonly clearListedChannels: "not-confirmed" } | { readonly clearListedChannels: "confirmed"; readonly expectedGeneration: string | null })
export type KeptFiltersResult = { readonly kind: "removed"; readonly filters: number } | Exclude<LocalFilterWriteResult, { readonly kind: "result"; readonly result: { readonly ok: true } }>
export type ChannelLabelRefresh = { readonly acct: AccountKey; readonly private: boolean; readonly channel: ChannelLabel }
export type ChannelLabelResult = { readonly kind: "refreshed"; readonly filters: number } | { readonly kind: "refused"; readonly reason: "private" | "invalid" } | LocalFilterWriteResult
export type LocalFilterWriteResult =
  | { readonly kind: "unconfirmed"; readonly cause: { readonly kind: "authority" | "readback" } | { readonly kind: "read-failed"; readonly error: unknown } }
  | { readonly kind: "result"; readonly result: ChangeResult }
  | {
      readonly kind: "unavailable"
      readonly reason: "startup" | "newer-layout" | "sync-writer-required" | "account-context" | "stale"
    }

export type LocalWriteStorage = {
  get(keys: readonly string[] | null): Promise<Readonly<Record<string, unknown>>>
  set(items: Readonly<Record<string, JsonValue>>): Promise<void>
}

export type SyncClock = {
  now(): number
  wallNow(): number
  after(milliseconds: number, run: () => void): () => void
}

export type SyncStorage = {
  get(): Promise<Readonly<Record<string, unknown>>>
  set(items: Readonly<Record<string, JsonValue>>): Promise<void>
  remove?(keys: readonly string[]): Promise<void>
  subscribe(changed: () => void): () => void
}

export type FlushSource = { kind: "set"; sent: readonly SyncDocumentRecord[]; repairs: readonly SyncDocumentRecord[] } | { kind: "readback"; repairs: readonly SyncDocumentRecord[] }
export type SyncFlushResult =
  | { readonly kind: "reconciliation-held"; readonly result: Exclude<SyncJoinResult, { kind: "committed" | "cancelled" }> }
  | { kind: "deferred"; notBefore: number }
  | { kind: "idle" }
  | { kind: "reconciled"; repaired: readonly SyncDocumentRecord[]; mutations?: Extract<SyncJoinResult, { kind: "committed" }>["mutations"] }
  | { kind: "pushed"; sent: readonly SyncDocumentRecord[]; repaired: readonly SyncDocumentRecord[]; mutations?: Extract<SyncJoinResult, { kind: "committed" }>["mutations"] }
  | { kind: "unavailable"; reason?: "changed-generation" }
  | { kind: "blocked" }
  | { kind: "cleaned"; removed: readonly string[] }
  | { kind: "sync-set-failed"; error: unknown; sent: readonly SyncDocumentRecord[]; recoveryPersistence?: { error: unknown } }
  | { kind: "acknowledgement-failed"; error: unknown; source: FlushSource }
  | { kind: "unconfirmed"; sent: readonly SyncDocumentRecord[]; cause: { kind: "authority" | "readback" } | { kind: "read-failed"; error: unknown } }

export type SyncReceiveKey = Extract<DocumentKey, { kind: "settings" | "filter" | "setup" }>

export type SyncReceiveResult =
  | { readonly kind: "idle" }
  | { readonly kind: "adopted"; readonly received: SyncDocumentRecord }
  | { readonly kind: "unavailable"; readonly reason: "authority" | "history" | "account-context" | "document" | "pending" | "conflict" }
  | { readonly kind: "local-set-failed"; readonly error: unknown; readonly received: SyncDocumentRecord }
  | { readonly kind: "cleanup-failed"; readonly error: unknown; readonly received: SyncDocumentRecord }
  | { readonly kind: "unconfirmed"; readonly received: SyncDocumentRecord; readonly cause: { readonly kind: "authority" | "readback" } | { readonly kind: "read-failed"; readonly error: unknown } }

export type SyncReconciliationNotice = {
  readonly kind: "reconciliation"
  readonly adopted: readonly SyncDocumentRecord[]
  readonly reverted: readonly DocumentKey[]
  readonly replication: "pending" | "confirmed"
  readonly mutations: Extract<SyncJoinResult, { kind: "committed" }>["mutations"]
}
export type SyncAutomaticResult = SyncFlushResult | SyncReconciliationNotice | ReceivedResetResult | { kind: "rejected"; error: unknown }

export type LocalFilterWriterDependencies = {
  readonly resetReceive?: SyncResetReceiveHost
  readonly syncMutationPace?: SyncMutationPace
  readonly featureAccess?: FeatureAccess
  readonly allocateShortcut?: () => string
  readonly settingsImport?: SettingsImportHost
  readonly canonicalAuthority?: CanonicalAuthorityHost
  readonly recovery?: RecoveryHost
  readonly join?: SyncJoinHost
  readonly removal?: AccountRemovalHost
  readonly session?: SessionStorage
  readonly local: LocalWriteStorage
  readonly sync: SyncStorage
  readonly now: () => number
  readonly generation: () => string
  readonly syncClock: SyncClock
  readonly onSyncResult: (result: SyncAutomaticResult) => void
}

export type LocalFilterWriter = PlaylistCacheOwner &
  ProgressOwner &
  SettingsFileOwner &
  SettingsImportOwner &
  AccountLabelsOwner & {
    receiveSyncReset(): Promise<ReceivedResetResult>
    readWithdrawnWork(origin: UiOrigin): Promise<HeldWorkRead>
    recoverWithdrawnWork(origin: UiOrigin, input: { readonly review: WithdrawnWorkReview; readonly job: HeldJobSelection }): Promise<ExactRecoveryResult>
    readCanonicalAuthority(origin: UiOrigin): Promise<CanonicalAuthorityRead>
    releaseRetainedAuthority(origin: UiOrigin, review: CanonicalAuthorityReview): Promise<CanonicalAuthorityResult>
    resumeRetainedAuthority(origin: UiOrigin): Promise<CanonicalAuthorityResult>
    readInterimRecovery(): Promise<RecoveryRead>
    discardInterimItem(origin: UiOrigin, input: { readonly capture: RecoveryCapture; readonly item: RecoveryItemId }): Promise<RecoveryTransactionResult>
    prepareInterimPlaylistRestore(origin: UiOrigin, input: { readonly capture: RecoveryCapture; readonly item: RecoveryItemId }): Promise<PlaylistRestorePreparation>
    restoreInterimPlaylist(origin: UiOrigin, input: { readonly choice: PlaylistDestinationChoice; readonly acct: AccountKey }): Promise<RecoveryTransactionResult>
    cancelInterimPlaylistRestore(origin: UiOrigin, choice: PlaylistDestinationChoice): void
    resumeInterimPlaylistRestore(origin: UiOrigin): Promise<RecoveryTransactionResult>
    prepareInterimFilterReplacement(origin: UiOrigin, input: { readonly capture: RecoveryCapture; readonly item: RecoveryItemId }): Promise<RecoveryPreparation>
    replaceInterimFilter(origin: UiOrigin, confirmation: FilterReplacementConfirmation): Promise<RecoveryTransactionResult>
    cancelInterimFilterReplacement(origin: UiOrigin, confirmation: FilterReplacementConfirmation): void
    resumeInterimFilterReplacement(origin: UiOrigin): Promise<RecoveryTransactionResult>
    readInterimInstallation(origin: UiOrigin): Promise<InterimInstallationStatus>
    installInterimConversion(origin: UiOrigin, review: InterimInstallationReview): Promise<InterimInstallationResult>
    resumeInterimInstallation(origin: UiOrigin): Promise<InterimInstallationResult>
    beginSyncJoin(origin: UiOrigin): SyncJoinOperation
    applySyncJoin(
      origin: UiOrigin,
      input: { readonly kind: "automatic"; readonly review: SyncJoinReview } | { readonly kind: "choice"; readonly review: SyncJoinReview; readonly choice: SyncJoinSide }
    ): Promise<SyncJoinResult>
    cancelSyncJoin(origin: UiOrigin): Promise<SyncJoinResult>
    readSyncJoin(origin: UiOrigin): Promise<SyncJoinStatus>
    resumeSyncJoin(origin: UiOrigin): Promise<SyncJoinResult>
    readAgreement(origin: UiOrigin): Promise<AgreementRead>
    agree(origin: UiOrigin, input: AgreementInput): Promise<AgreementResult>
    resumeRetainedAgreement(origin: UiOrigin): Promise<AgreementResult>
    readInterimNote(): Promise<InterimNoteRead>
    prepareAccountRemoval(origin: UiOrigin, acct: AccountKey): Promise<RemovalPreparation>
    removeAccountSetup(origin: UiOrigin, confirmation: RemovalConfirmation): Promise<RemovalResult>
    readSession(): Promise<SessionRead>
    readTabProjection(request: TabProjectionRequest): Promise<TabProjectionRead>
    readLastAccount(scope: NormalWindowRouting): Promise<LastAccountRead>
    changeSession(change: SessionChange): Promise<SessionWrite>
    readClaimNotice(): Promise<ClaimNoticeRead>
    changeDeviceSetting(origin: UiOrigin, change: DeviceSettingChange): Promise<DeviceSettingAnswer>
    markUpgradeNote(flag: UpgradeNoteFlag): Promise<UpgradeNoteFlagResult>
    acknowledgeClaimNotice(origin: NormalUiOrigin, expected: Snapshot<ClaimNotice>): Promise<ClaimNoticeAcknowledgement>
    read(view: "settings"): Promise<SettingsRead>
    subscribe(fn: (event: SettingsEvent) => void): () => void
    changeKeySetting(origin: UiOrigin, change: KeySettingChange, principal: string | undefined): Promise<KeySettingAnswer>
    changeFeatureSetting(origin: UiOrigin, change: FeatureSettingChange): Promise<FeatureSettingWriteResult>
    changeSharedSetting(origin: UiOrigin, change: SharedSettingChange): Promise<LocalSettingsWriteResult>
    readSetup(acct: AccountKey): Promise<SetupRead>
    subscribeSetup(fn: (event: SetupEvent) => void): () => void
    subscribeView(fn: (event: ConfirmedViewChange) => void, revoked?: () => void): () => void
    changeSetupDestination(origin: UiOrigin, change: SetupDestinationChange): Promise<SetupDestinationResult>
    /** Records or clears Missing and Full marks, which may use the synced headroom (YT-ADD-36, SYNC-16). Private windows write none. */
    markPlaylists(request: SetupMarkRequest): Promise<SetupDestinationResult>
    readAutoAddChoice(origin: UiOrigin, request: AutoAddReadChange): Promise<AutoAddReadAnswer>
    changeAutoAddChoice(origin: UiOrigin, change: AutoAddChoiceChange): Promise<AutoAddChoiceResult>
    /** Claims the unclaimed 1.x setup for the account `host` vouches for (ACC-30). The lane stays held through the host's ownership lookup. */
    claim(host: ClaimHost): Promise<ClaimTransactionResult>
    discardUnclaimed(origin: UiOrigin): Promise<UnclaimedDiscard>
    change(origin: UiOrigin, change: LocalFilterChange): Promise<LocalFilterWriteResult>
    changeFilterChannel(origin: UiOrigin, change: FilterChannelChange): Promise<LocalFilterWriteResult>
    /** Writes a listed channel's fresh title and @handle into each of the account's filters that lists it, in the headroom (YT-CF-10, SYNC-16). */
    refreshChannelLabels(request: ChannelLabelRefresh): Promise<ChannelLabelResult>
    /** Turns every kept filter into a tombstone (SYNC-14, YT-CF-17). */
    removeKeptFilters(origin: UiOrigin): Promise<KeptFiltersResult>
    receiveSyncDocument(key: SyncReceiveKey): Promise<SyncReceiveResult>
    flushSync(): Promise<SyncFlushResult>
    startSync(): Promise<void>
    dispose(): Promise<void>
  }

/** DATA-42: Discard deletes the unclaimed 1.x setup, the same way a claim consumes it. */
export type UnclaimedDiscard =
  | { readonly kind: "discarded" | "absent" }
  | { readonly kind: "failed"; readonly stage: "set" }
  | TabProjectionUnavailable
  | TabProjectionInvalid
  | { readonly kind: "refused"; readonly reason: "invalid" }

export class StartupReadinessError extends Error {
  constructor(
    readonly result:
      | Extract<ReceivedResetResult, { kind: "reset-held" }>
      | { readonly kind: "consent-held"; readonly work: readonly HeldWorkView[] }
      | { readonly kind: "pending-join"; readonly observation: "accepted" | "outbound" | "choice" | "invalid" | "newer-version" }
      | { readonly kind: "interim-held"; readonly result: Exclude<InterimRetentionResult, { kind: "not-interim" | "newer-layout" }> }
      | Exclude<StartupExecutionResult, { kind: "ok" | "newer-layout" }>
      | { readonly kind: "disposed" }
      | { readonly kind: "pending-removal"; readonly result: Exclude<RemovalResult, { kind: "committed" | "unchanged" }> }
  ) {
    super("Local startup did not release this owner")
    this.name = "StartupReadinessError"
  }
}

export function createLocalFilterWriter(deps: LocalFilterWriterDependencies): LocalFilterWriter {
  return createOwner(deps).writer
}

export function createStartingLocalFilterWriter(deps: LocalFilterWriterDependencies & { readonly startup: StoreStartupHost }): LocalFilterWriter & { ready(): Promise<"ok" | "newer-layout"> } {
  const owner = createOwner(deps, deps.startup)
  return { ...owner.writer, ready: () => owner.readiness }
}

/** Starts the owner's startup reads in the lane. */
function startReadiness(owner: Owner) {
  const { ownerStartup: startup } = owner

  const readiness: Promise<"ok" | "newer-layout"> = startup
    ? owner.ownerEnqueue(async () => {
        try {
          const full = await owner.ownerLocal.get(null)
          if (owner.ownerDisposed()) throw new StartupReadinessError({ kind: "disposed" })
          const resetArchive = classifyRetainedAuthority(full)
          if (owner.ownerAccess.protocolHeld && Object.hasOwn(full, receivedResetKey) && resetArchive.kind === "canonical-archive")
            return await canonicalStartup(startup, full, resetArchive.checkpoint)
          if (owner.ownerAccess.protocolHeld) {
            owner.ownerState.initialization = "consent-held"
            throw new StartupReadinessError({ kind: "consent-held", work: isJsonObject(full) ? classifyConsentWork(full) : [] })
          }
          const archived = classifyRetainedAuthority(full)
          if (archived.kind === "canonical-archive") return await canonicalStartup(startup, full, archived.checkpoint)
          if (owner.ownerAccess.pending("feature", "key")) {
            owner.ownerState.initialization = "consent-held"
            throw new StartupReadinessError({ kind: "consent-held", work: isJsonObject(full) ? classifyConsentWork(full) : [] })
          }
          if (Object.hasOwn(full, receivedResetKey)) {
            const reset = await owner.ownerCommands.receive.receiveResetInLane()
            if (reset.kind === "reset-held") throw new StartupReadinessError(reset)
          }
          if (Object.hasOwn(full, pendingSyncJoinKey)) {
            const check = readSyncJoinCheckpoint(full[pendingSyncJoinKey])
            if (!(check.kind === "valid" && check.checkpoint.phase === "off")) {
              const header = await startup.readInterimSnapshot()
              if (
                hasInterimMarkers(full) ||
                header.checkpoint.kind !== "absent" ||
                Object.keys(header.source).some(name => name.startsWith("account:") || ["savedAccountKeys", "sessionConsent", "sessionGeneration", "legacyClaimed"].includes(name)) ||
                (typeof full.schema === "number" && full.schema > STORAGE_SCHEMA_VERSION)
              ) {
                owner.ownerState.initialization = "pending-join"
                throw new StartupReadinessError({ kind: "pending-join", observation: "invalid" })
              }
              owner.ownerState.initialization = "pending-join"
              throw new StartupReadinessError({
                kind: "pending-join",
                observation: check.kind === "valid" ? (check.checkpoint.phase === "off" ? "invalid" : check.checkpoint.phase) : check.kind === "newer-version" ? "newer-version" : "invalid"
              })
            }
          }
          const retained = await executeInterimRetention({
            local: owner.ownerLocal,
            snapshot: () => startup.readInterimSnapshot(),
            isStopped: owner.ownerDisposed,
            context: initial => {
              const context = startup.context
              const paths = new Set(["doc:settings"])
              for (const [key, body] of Object.entries(initial.source)) {
                if (!key.startsWith("account:")) continue
                const acct = key.slice(8),
                  setup = `doc:setup:${acct}`
                if (parseDocumentKey(setup)?.kind !== "setup") continue
                paths.add(setup)
                if (!isJsonObject(body) || !isJsonObject(body.filters)) continue
                for (const playlist of Object.keys(body.filters)) {
                  const path = `doc:filter:${acct}:${playlist}`
                  if (parseDocumentKey(path)?.kind === "filter") paths.add(path)
                }
              }
              return {
                deviceId: context.deviceId,
                at: context.at,
                platform: context.platform,
                commands: context.commands,
                interimShortcutId: context.shortcutId,
                documentGenerations: Object.fromEntries([...paths].map(path => [path, `${context.settingsGen}:${path}`]))
              }
            }
          })
          if (owner.ownerDisposed()) throw new StartupReadinessError({ kind: "disposed" })
          if (retained.kind === "failed" && retained.stage === "snapshot") throw retained.error
          if (retained.kind === "newer-layout") {
            owner.ownerState.initialization = "newer-layout"
            return "newer-layout"
          }
          if (retained.kind !== "not-interim") {
            owner.ownerState.interimResult = retained
            owner.ownerState.initialization = "interim-held"
            owner.deactivate("stopped")
            owner.settingsListeners.clear()
            owner.revokeViews()
            throw new StartupReadinessError({ kind: "interim-held", result: retained })
          }
          let classified = false
          const result = await executeLegacyStartup({
            local: owner.ownerLocal,
            isStopped: () => owner.ownerDisposed() || owner.ownerAccess.protocolHeld,
            host: {
              ...startup,
              async readSnapshot() {
                const current = await startup.readSnapshot()
                if (!classified) {
                  classified = true
                  const plan = planLegacyStartup(current, startup.context)
                  owner.ownerState.agreementContext =
                    plan.kind === "upgrade" || plan.kind === "resume"
                      ? "upgrade-note"
                      : plan.kind === "fresh" ||
                          (plan.kind === "current" &&
                            current.device === undefined &&
                            current.settingsDocument === undefined &&
                            current.unclaimed === undefined &&
                            current.legacy.presentKeys.length === 0)
                        ? "first-run"
                        : "existing"
                }
                return current
              }
            }
          })
          if (owner.ownerDisposed()) throw new StartupReadinessError({ kind: "disposed" })
          if (result.kind !== "ok" && result.kind !== "newer-layout") throw new StartupReadinessError(result)
          if (result.kind === "ok") {
            const completion = await owner.ownerCommands.removal.completePendingRemoval()
            if (owner.ownerState.interimResult) throw new StartupReadinessError({ kind: "interim-held", result: owner.ownerState.interimResult })
            if ("stage" in completion || completion.kind === "result" || completion.kind === "unavailable") throw new StartupReadinessError({ kind: "pending-removal", result: completion })
            if (!owner.ownerDeps.syncMutationPace) {
              owner.mutationPace.lastMonotonic = owner.ownerDeps.syncClock.now()
              owner.mutationPace.nextInvocation = owner.mutationPace.lastMonotonic + 5000
              owner.mutationPace.invalid = !Number.isFinite(owner.mutationPace.lastMonotonic) || owner.mutationPace.lastMonotonic < 0 || owner.mutationPace.nextInvocation > Number.MAX_SAFE_INTEGER
            }
          }
          owner.ownerState.initialization = result.kind
          return result.kind
        } catch (error) {
          if (owner.ownerState.initialization !== "interim-held" && owner.ownerState.initialization !== "pending-join" && owner.ownerState.initialization !== "consent-held")
            owner.ownerState.initialization = "failed"
          throw error
        }
      })
    : Promise.resolve("ok")
  // Construction may precede the consumer attaching its ready rejection handler.
  void readiness.catch(() => {})
  async function canonicalStartup(host: StoreStartupHost, full: Readonly<Record<string, unknown>>, checkpoint: Snapshot<RetainedCanonicalAuthorityV5>): Promise<"ok" | "newer-layout"> {
    const handoff = checkpoint.handoff,
      original = archiveRetained(checkpoint.archive),
      authorityHost = owner.ownerDeps.canonicalAuthority ?? { kind: "unavailable" }
    async function hold(holder: "authority-host" | "controller" | "stale", capability?: CanonicalOwnerCapability): Promise<never> {
      if (capability) {
        owner.ownerCommands.authority.ownedCapabilities.splice(owner.ownerCommands.authority.ownedCapabilities.indexOf(capability), 1)
        await capability.release()
      }
      owner.ownerState.interimResult = { kind: "canonical-authority", checkpoint, owner: holder }
      owner.ownerState.initialization = "interim-held"
      owner.deactivate("stopped")
      owner.settingsListeners.clear()
      owner.revokeViews()
      throw new StartupReadinessError({ kind: "interim-held", result: owner.ownerState.interimResult })
    }
    if (authorityHost.kind !== "fixture") return hold("authority-host")
    if (owner.ownerDisposed() || (owner.ownerAccess.protocolHeld && !Object.hasOwn(full, receivedResetKey))) throw new StartupReadinessError({ kind: "disposed" })
    const epoch = await authorityHost.observeSource({ source: owner.agreementJson(original.source) })
    if (owner.ownerDisposed()) throw new StartupReadinessError({ kind: "disposed" })
    if (epoch.kind !== "source-epoch" || epoch.sourceEpoch !== handoff.sourceEpoch) return hold("authority-host")
    const acquired = await authorityHost.acquire({ handoffId: handoff.handoffId, sourceEpoch: handoff.sourceEpoch })
    if (acquired.kind !== "exclusive") return hold("controller")
    const owned = acquired.capability
    owner.ownerCommands.authority.ownedCapabilities.push(owned)
    if (owner.ownerDisposed()) throw new StartupReadinessError({ kind: "disposed" })
    const second = await owner.ownerLocal.get(null),
      raw = await host.readInterimSnapshot()
    if (owner.ownerDisposed()) throw new StartupReadinessError({ kind: "disposed" })
    const selected = (keep: (key: string) => boolean) => Object.fromEntries(Object.entries(second).filter(([key]) => keep(key)))
    if (
      !isJsonObject(second) ||
      !isJsonValue(raw) ||
      !sameJson(second[interimConversionKey], full[interimConversionKey]) ||
      !coversArchivedSource(second, checkpoint) ||
      !sameJson(selected(isInterimSourceKey), raw.source) ||
      !sameJson(selected(isInterimCanonicalKey), raw.canonical) ||
      !sameJson({ kind: "present", value: second[interimConversionKey] }, raw.checkpoint) ||
      !sameJson(original.historicalAuthorization, raw.historicalAuthorization) ||
      !sameJson(original.priorCredentialPresence, raw.priorCredentialPresence)
    )
      return hold("stale", owned)
    if ((await owned.assertCurrent()) !== "current" || owner.ownerDisposed()) return hold("controller", owned)
    owner.ownerState.canonicalOwner = { kind: "active", capability: owned, record: owner.agreementJson(second[interimConversionKey]), checkpoint, keys: archivedKeys(checkpoint) }
    if (owner.ownerAccess.protocolHeld || owner.ownerAccess.pending("feature", "key")) {
      owner.ownerState.initialization = "consent-held"
      throw new StartupReadinessError({ kind: "consent-held", work: classifyConsentWork(second) })
    }
    const join = readSyncJoinCheckpoint(second[pendingSyncJoinKey])
    if (join.kind !== "absent" && !(join.kind === "valid" && join.checkpoint.phase === "off")) {
      owner.ownerState.initialization = "pending-join"
      throw new StartupReadinessError({
        kind: "pending-join",
        observation: join.kind === "valid" ? (join.checkpoint.phase === "off" ? "invalid" : join.checkpoint.phase) : join.kind === "newer-version" ? "newer-version" : "invalid"
      })
    }
    if (typeof second.schema === "number" && second.schema > STORAGE_SCHEMA_VERSION) {
      owner.ownerState.initialization = "newer-layout"
      return "newer-layout"
    }
    if (Object.hasOwn(second, receivedResetKey)) {
      const reset = await owner.ownerCommands.receive.receiveResetInLane()
      if (reset.kind === "reset-held") throw new StartupReadinessError(reset)
    }
    const completion = await owner.ownerCommands.removal.completePendingRemoval()
    if ("stage" in completion || completion.kind === "result" || completion.kind === "unavailable") throw new StartupReadinessError({ kind: "pending-removal", result: completion })
    if (owner.ownerState.canonicalOwner.kind !== "active" || owner.ownerDisposed()) throw new StartupReadinessError({ kind: "disposed" })
    if (!owner.ownerDeps.syncMutationPace) {
      owner.mutationPace.lastMonotonic = owner.ownerDeps.syncClock.now()
      owner.mutationPace.nextInvocation = owner.mutationPace.lastMonotonic + 5000
      owner.mutationPace.invalid = !Number.isFinite(owner.mutationPace.lastMonotonic) || owner.mutationPace.lastMonotonic < 0 || owner.mutationPace.nextInvocation > Number.MAX_SAFE_INTEGER
    }
    if (!owner.ownerAccess.protocolHeld && !owner.ownerDisposed()) owner.ownerState.initialization = "ok"
    return "ok"
  }
  return readiness
}

/** Creates the coordinator, then each command module, then starts readiness. */
function createOwner(deps: LocalFilterWriterDependencies, startup?: StoreStartupHost) {
  const commands: OwnerCommands = {
    get removal() {
      return removal
    },
    get settings() {
      return settings
    },
    get consent() {
      return consent
    },
    get flush() {
      return flush
    },
    get receive() {
      return receive
    },
    get filters() {
      return filters
    },
    get accounts() {
      return accounts
    },
    get setup() {
      return setup
    },
    get agreement() {
      return agreement
    },
    get installation() {
      return installation
    },
    get join() {
      return join
    },
    get authority() {
      return authority
    },
    get recovery() {
      return recovery
    }
  }
  const owner = createOwnerCoordinator(deps, startup, commands)
  const removal = createOwnerRemoval(owner)
  const settings = createOwnerSettings(owner)
  const consent = createOwnerConsent(owner)
  const flush = createOwnerFlush(owner)
  const receive = createOwnerReceive(owner)
  const filters = createOwnerFilters(owner)
  const accounts = createOwnerAccounts(owner)
  const setup = createOwnerSetup(owner)
  const agreement = createOwnerAgreement(owner)
  const installation = createOwnerInstallation(owner)
  const join = createOwnerJoin(owner)
  const authority = createOwnerAuthority(owner)
  const recovery = createOwnerRecovery(owner)
  const readiness = startReadiness(owner)
  const writer: LocalFilterWriter = {
    ...owner.writer,
    ...removal.writer,
    ...settings.writer,
    ...consent.writer,
    ...receive.writer,
    ...filters.writer,
    ...accounts.writer,
    ...setup.writer,
    ...agreement.writer,
    ...installation.writer,
    ...join.writer,
    ...authority.writer,
    ...recovery.writer
  }
  return { writer, readiness }
}
