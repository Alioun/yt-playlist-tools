import type { LocalFilterWriterDependencies } from "./local-filter-writer"
import { STORAGE_SCHEMA_VERSION, parseDocumentKey } from "../../shared/model"
import { isJsonObject } from "../../shared/contracts/json"
import type { Snapshot } from "../../shared/model/settings-view"
import type { RemovalResult } from "./account-removal-execution"
import { classifyRetainedAuthority, type CanonicalOwnerCapability } from "./interim-canonical-authority"
import { receivedResetKey, type ReceivedResetResult } from "./sync-reset-receive"
import { classifyConsentWork, type HeldWorkView } from "./consent-work"
import { executeInterimRetention, type InterimRetentionResult } from "./interim-retention"
import { pendingSyncJoinKey, readSyncJoinCheckpoint } from "./sync-join-persistence"
import { planLegacyStartup } from "./legacy-startup"
import { executeLegacyStartup, type StartupExecutionResult } from "./legacy-execution"
import type { StoreStartupHost } from "./interim-persistence"
import type { RetainedCanonicalAuthorityV5 } from "./interim-recovery-record"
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
import { createOwnerJoin } from "./owner-join"
import { createOwnerAuthority } from "./owner-authority"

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

export type AcquireArchive = (
  owner: Owner,
  host: StoreStartupHost,
  full: Readonly<Record<string, unknown>>,
  checkpoint: Snapshot<RetainedCanonicalAuthorityV5>,
  authorityHost: Extract<NonNullable<LocalFilterWriterDependencies["canonicalAuthority"]>, { kind: "fixture" }>,
  hold: (holder: "authority-host" | "controller" | "stale", capability?: CanonicalOwnerCapability) => Promise<never>
) => Promise<"ok" | "newer-layout">

/** Starts the owner's startup reads in the lane. */
function startReadiness(owner: Owner, acquire?: AcquireArchive) {
  const { ownerStartup: startup } = owner

  const readiness: Promise<"ok" | "newer-layout"> = startup
    ? owner.ownerEnqueue(async () => {
        try {
          const full = await owner.ownerLocal.get(null)
          if (owner.ownerDisposed()) throw new StartupReadinessError({ kind: "disposed" })
          const archived = classifyRetainedAuthority(full)
          if (owner.ownerAccess.protocolHeld && Object.hasOwn(full, receivedResetKey) && archived.kind === "canonical-archive") return await canonicalStartup(startup, full, archived.checkpoint)
          if (owner.ownerAccess.protocolHeld) {
            owner.ownerState.initialization = "consent-held"
            throw new StartupReadinessError({ kind: "consent-held", work: isJsonObject(full) ? classifyConsentWork(full) : [] })
          }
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
    const authorityHost = owner.ownerDeps.canonicalAuthority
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
    if (!acquire || authorityHost?.kind !== "fixture") return hold("authority-host")
    return acquire(owner, host, full, checkpoint, authorityHost, hold)
  }
  return readiness
}

/** Creates the coordinator, then each command module, then starts readiness. */
export function createOwner(deps: LocalFilterWriterDependencies, startup?: StoreStartupHost, acquire?: AcquireArchive) {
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
    get join() {
      return join
    },
    get authority() {
      return authority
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
  const join = createOwnerJoin(owner)
  const authority = createOwnerAuthority(owner)
  const readiness = startReadiness(owner, acquire)
  const writer = {
    ...owner.writer,
    ...removal.writer,
    ...settings.writer,
    ...consent.writer,
    ...receive.writer,
    ...filters.writer,
    ...accounts.writer,
    ...setup.writer,
    ...agreement.writer,
    ...join.writer
  }
  return { owner, writer, readiness }
}

// The extension has no interim conversion controls. Startup still validates and holds any retained work.
export function createBackgroundWriter(deps: LocalFilterWriterDependencies & { readonly startup: StoreStartupHost }) {
  const { writer, readiness } = createOwner(deps, deps.startup)
  return { ...writer, ready: () => readiness }
}

export type BackgroundWriter = ReturnType<typeof createBackgroundWriter>
