import { keySettingsProgressKey, readKeySettingsProgress, recoverKeySettings, keySettingsAccounts } from "./key-settings-progress"
import { recoverFeatureProgress } from "./feature-settings-progress"
import { CONSENT_VERSION, documentKey, parseDocumentKey } from "../../shared/model"
import { cacheDeviceAuthority } from "./playlist-cache"
import { executeExactRetainedPlaylist, readExactPlaylistSync, executeExactRetainedFilter, readExactFilterSync } from "./withdrawn-document-recovery"
import { readConsentDevice, agreementItems, freezeConsentValue } from "./consent-withdrawal"
import { createConsentRecovery } from "./consent-recovery"
import { executeExactRetainedInstallation, executeExactRetainedInstallationAcceptance } from "./retained-installation-recovery"
import { executeExactRetainedAgreement, executeExactRetainedV1Acceptance, type ExactRetainedAgreementPermit, type RetainedAgreementRecoveryExecution } from "./retained-agreement-recovery"
import { agreementOrigin, freezeAgreement, parseAgreementChoice, type AgreementRead, type AgreementInput, type AgreementResult, type AgreementReview, type AgreementWrite } from "./consent-agreement"
import { prepareFirstEditHistory } from "./first-edit-provenance"
import type { JsonObject } from "../../shared/contracts/json"
import { planSyncWrite, sameSyncJson } from "./sync-write-admission"
import type { SetupEvent } from "./setup-edit"
import { resumePendingAccountRemoval, type AccountRemovalHost } from "./account-removal-execution"
import { classifyRetainedAuthority } from "./interim-canonical-authority"
import { authorizeReceivedResetRecovery } from "./sync-reset-receive"
import { interimConversionKey } from "./interim-persistence"
import { consentJobsKey } from "./consent-jobs"
import { classifyConsentWork } from "./consent-work"
import { isJsonObject, snapshot, repairedHistory, authority, type Owner } from "./owner-coordinator"
import type { UiOrigin, LocalWriteStorage, SettingsEvent, LocalFilterWriter } from "./local-filter-writer"

/** Consent recovery: reviewing and recovering withdrawn work, and the held agreement it confirms first. */
export function createOwnerConsent(owner: Owner) {
  const {
    deps,
    startup,
    ownerState,
    commands,
    ownerAccess,
    storage,
    canonicalCurrent,
    sync,
    retainedHold,
    local,
    agreementReviews,
    removalPort,
    listeners,
    viewListeners,
    removalDependencies,
    importExecution,
    importTask,
    enqueue,
    disposed,
    agreementJson,
    agreementBarrier
  } = owner

  async function heldObservation(): Promise<JsonObject | undefined> {
    const first = await local.get(null)
    if (!isJsonObject(first) || disposed()) return
    const revision = ownerState.agreementRevision,
      second = await local.get(null)
    if (!isJsonObject(second) || disposed() || revision !== ownerState.agreementRevision || !sameSyncJson(first, second)) return
    return snapshot(second)
  }
  async function heldAgreement(origin: UiOrigin): Promise<AgreementRead> {
    if (!agreementOrigin(origin)) return { kind: "invalid", field: "records" }
    if (disposed()) return { kind: "unavailable", reason: "disposed" }
    try {
      const records = await heldObservation()
      if (!records) return { kind: "unavailable", reason: "stale" }
      const read = readConsentDevice(records)
      if (read.kind !== "supported" || read.control?.state.kind === "withdrawing") return { kind: "unavailable", reason: read.kind === "newer-layout" ? "newer-layout" : "consent-held" }
      const review: AgreementReview = Object.freeze({ kind: "agreement-review" })
      agreementReviews.set(review, { origin: snapshot(origin), records, revision: ownerState.agreementRevision, retained: undefined, context: "existing", consumed: false })
      return {
        kind: "review",
        version: CONSENT_VERSION,
        review,
        presentation: freezeConsentValue({ kind: "held", consent: read.device.consent, work: classifyConsentWork(records), allowedChoice: "disclosure", activation: "held" })
      }
    } catch {
      return { kind: "unavailable", reason: "stale" }
    }
  }
  function heldAgree(origin: UiOrigin, input: AgreementInput): Promise<AgreementResult> {
    if (
      !agreementOrigin(origin) ||
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Reflect.ownKeys(input).length !== 4 ||
      Reflect.ownKeys(input).some(
        key => typeof key !== "string" || !["review", "displayedVersion", "choice", "access"].includes(key) || !("value" in (Object.getOwnPropertyDescriptor(input, key) ?? {}))
      )
    )
      return Promise.resolve({ kind: "refused", reason: "invalid" })
    const capture = agreementReviews.get(input.review),
      choice = parseAgreementChoice(input.choice),
      version = input.displayedVersion
    if (!capture || capture.consumed || !sameSyncJson(origin, capture.origin)) return Promise.resolve({ kind: "unavailable", reason: "stale" })
    capture.consumed = true
    if (choice.kind !== "disclosure") return Promise.resolve({ kind: "unavailable", reason: "consent-held" })
    return enqueue(async () => {
      try {
        const records = await heldObservation()
        if (!records || capture.revision !== ownerState.agreementRevision || !sameSyncJson(records, capture.records)) return { kind: "unavailable", reason: "stale" }
        const read = readConsentDevice(records)
        if (read.kind !== "supported" || !read.control) return { kind: "unavailable", reason: "consent-held" }
        if (version !== CONSENT_VERSION) return { kind: "unavailable", reason: "newer-consent" }
        const items = agreementItems(read, deps.now())
        if (!items || !isJsonObject(items.device.consent)) return { kind: "unavailable", reason: "consent-held" }
        const consent = readConsentDevice({ schema: records.schema!, ...items })
        if (consent.kind !== "supported" || !consent.device.consent) return { kind: "unavailable", reason: "consent-held" }
        if (disposed()) return { kind: "unavailable", reason: "disposed" }
        let write: AgreementWrite = { kind: "resolved" }
        try {
          await storage.set(items)
        } catch (error) {
          write = { kind: "rejected", error }
        }
        let after
        try {
          after = await local.get(null)
        } catch (error) {
          return { kind: "unconfirmed", stage: "consent-only", write, cause: { kind: "read-failed", error } }
        }
        if (disposed()) return { kind: "unconfirmed", stage: "consent-only", write, cause: { kind: "stopped" } }
        if (!isJsonObject(after) || !sameSyncJson({ ...records, ...items }, after)) {
          if (write.kind === "rejected" && isJsonObject(after) && sameSyncJson(records, after)) return { kind: "failed", stage: "consent-only", write }
          return { kind: "unconfirmed", stage: "consent-only", write, cause: { kind: "readback" } }
        }
        return { kind: "committed", consent: consent.device.consent, settingsChanged: false, applications: [], blocked: [], mutations: [{ stage: "consent-only", write }], activation: "held" }
      } catch (error) {
        return { kind: "failed", stage: "before-set", error }
      }
    })
  }
  function confirmRetainedAgreementInLane(permit: ExactRetainedAgreementPermit): Promise<RetainedAgreementRecoveryExecution> {
    return executeExactRetainedAgreement(permit, {
      async setLedger(ledger) {
        if (disposed()) throw new Error("Writer disposed")
        await storage.set({ [consentJobsKey]: ledger })
      },
      async setConfirmed(record) {
        if (disposed()) throw new Error("Writer disposed")
        await storage.set({ [interimConversionKey]: agreementJson(record) })
      }
    })
  }
  const consentRecovery = createConsentRecovery({
    async executeKeySettings(expected) {
      ownerState.keyExecution?.revoke()
      if (disposed() || ownerAccess.pending("import", "feature", "reset") || retainedHold(expected) || ownerState.canonical.kind === "lost") return { kind: "unavailable", reason: "stale" }
      if (ownerState.canonical.kind === "active" && !(await canonicalCurrent(await storage.get(null)))) return { kind: "unavailable", reason: "stale" }
      const current = await storage.get(null)
      if (!isJsonObject(current) || !sameSyncJson(current, expected)) return { kind: "unavailable", reason: "stale" }
      const original = readKeySettingsProgress(expected[keySettingsProgressKey])
      if (original.kind !== "valid" || original.record.state !== "accepted") return { kind: "unavailable", reason: "stale" }
      const consent = readConsentDevice(expected)
      if (consent.kind !== "supported" || !consent.device.consent || (consent.control && consent.control.state.kind !== "agreed")) return { kind: "unavailable", reason: "startup" }
      const binding = { device: cacheDeviceAuthority(expected.device), state: expected["consent:state"] ?? null }
      const exact: LocalWriteStorage = {
        get: keys => storage.get(keys),
        async set(items) {
          const before = await storage.get(null)
          if (
            disposed() ||
            !isJsonObject(before) ||
            !sameSyncJson(binding, { device: cacheDeviceAuthority(before.device), state: before["consent:state"] ?? null }) ||
            (ownerState.canonical.kind === "active" && !(await canonicalCurrent(before)))
          )
            throw Error("Key cleanup authority changed")
          if (Object.keys(items).some(name => name !== keySettingsProgressKey && name !== "sync" && !name.startsWith("doc:"))) throw Error("Key cleanup cannot write account authority")
          await storage.set(items)
        }
      }
      ownerAccess.enter("key")
      try {
        const result = await recoverKeySettings({ local: exact, stopped: disposed }, expected, async record => {
          let history = record.before.sync
          if (consent.device.syncOn) {
            const remote = await sync.get()
            for (const name of Object.keys(remote)) {
              if (!name.startsWith("s:setup:")) continue
              const key = parseDocumentKey(`doc:${name.slice(2)}`)
              if (key?.kind === "setup" && !Object.hasOwn(record.before, documentKey(key))) return false
            }
            const documents = Object.entries(record.effect).flatMap(([name, document]) => {
              const key = parseDocumentKey(name)
              return key && (key.kind === "settings" || key.kind === "setup") && isJsonObject(document) ? [{ key, document }] : []
            })
            const first = documents[0]
            if (!first) return false
            const admission = planSyncWrite({ local: { ...record.before, device: expected.device! }, sync: remote, intent: { kind: "changed-batch", documents: [first, ...documents.slice(1)] } })
            if (admission.kind === "unavailable" || admission.kind === "refused") return false
            if (admission.kind === "planned") {
              if (!isJsonObject(history)) return false
              history = repairedHistory(history, admission.repairs) ?? history
            }
          }
          const patch = prepareFirstEditHistory({ history: Object.hasOwn(record.before, "sync") ? { kind: "present", raw: history } : { kind: "absent" }, syncOn: consent.device.syncOn })
          if (patch.kind === "unavailable") return false
          const desired = patch.kind === "set" ? patch.sync : history
          return desired !== undefined && sameSyncJson(desired, record.effect.sync ?? record.before.sync!)
        })
        if (result.kind === "committed") {
          ownerAccess.settle("key", false)
          const events: (SettingsEvent | SetupEvent)[] = [
            { kind: "settings-changed", source: "local" },
            ...keySettingsAccounts(original.record).map(acct => ({ kind: "setup-changed", source: "local", acct }) satisfies SetupEvent)
          ]
          for (const event of events) {
            for (const listener of [...viewListeners]) {
              try {
                listener(event)
              } catch {}
            }
            for (const listener of [...listeners]) {
              try {
                listener(event)
              } catch {}
            }
          }
        }
        return result
      } finally {
        ownerAccess.leave("key")
      }
    },
    async executeFeatureSettings(expected) {
      if (disposed() || ownerAccess.pending("import", "reset") || retainedHold(expected) || ownerState.canonical.kind === "lost") return { kind: "unavailable", reason: "stale" }
      if (ownerState.canonical.kind === "active" && !(await canonicalCurrent(await storage.get(null)))) return { kind: "unavailable", reason: "stale" }
      const current = await storage.get(null)
      if (!isJsonObject(current) || !sameSyncJson(current, expected)) return { kind: "unavailable", reason: "stale" }
      const agreement = readConsentDevice(expected)
      if (agreement.kind !== "supported" || !agreement.device.consent || (agreement.control && agreement.control.state.kind !== "agreed")) return { kind: "unavailable", reason: "startup" }
      const consent = { device: cacheDeviceAuthority(expected.device), state: expected["consent:state"] ?? null }
      const exact: LocalWriteStorage = {
        get: keys => storage.get(keys),
        async set(items) {
          const before = await storage.get(null)
          if (
            disposed() ||
            !isJsonObject(before) ||
            !sameSyncJson(consent, { device: cacheDeviceAuthority(before.device), state: before["consent:state"] ?? null }) ||
            (ownerState.canonical.kind === "active" && !(await canonicalCurrent(before)))
          )
            throw Error("Feature cleanup authority changed")
          await storage.set(items)
        }
      }
      ownerAccess.enter("feature")
      try {
        const result = await recoverFeatureProgress({ local: exact, stopped: disposed }, expected)
        if (result.kind === "committed") {
          ownerAccess.settle("feature", false)
          // Recovery publishes a confirmed fact. Startup readiness remains held until reconstruction.
          for (const listener of [...viewListeners]) {
            try {
              listener({ kind: "settings-changed", source: "local" })
            } catch {}
          }
          for (const listener of [...listeners]) {
            try {
              listener({ kind: "settings-changed", source: "local" })
            } catch {}
          }
        }
        return result
      } finally {
        ownerAccess.leave("feature")
      }
    },
    async executeSyncReset(input) {
      if (disposed() || ownerAccess.pending("import", "key", "feature") || (ownerState.canonical.kind !== "inactive" && !(await canonicalCurrent(await storage.get(null)))))
        return { kind: "reset-held", reason: "authority" }
      if (classifyRetainedAuthority(input.current).kind === "canonical-archive" && ownerState.canonical.kind !== "active") return { kind: "reset-held", reason: "authority" }
      const authorized = await authorizeReceivedResetRecovery({ local: storage, ...input, stopped: disposed })
      if (authorized !== "authorized") return { kind: "reset-held", reason: "authority" }
      ownerAccess.protocolHeld = false
      ownerAccess.protocolClassified = true
      return commands.receive.receiveResetInLane()
    },
    executeSettingsImport: permit => (importExecution ? importTask(() => importExecution.recover(permit)) : Promise.resolve({ kind: "unavailable", reason: "cleanup-host" })),
    filterRecovery: {
      host: deps.recovery ?? { kind: "unavailable" },
      readSync: permit =>
        readExactFilterSync(permit, async () => {
          if (disposed()) throw new Error("Writer disposed")
          const raw = await deps.sync.get()
          if (disposed()) throw new Error("Writer disposed")
          return raw
        }),
      execute: permit =>
        executeExactRetainedFilter(permit, {
          async setFilter(effect) {
            if (disposed()) throw new Error("Writer disposed")
            const items: JsonObject = { [documentKey(effect.key)]: effect.after }
            if (effect.history.after.kind === "present") items.sync = effect.history.after.raw
            await storage.set(items)
          },
          async setLedger(ledger) {
            if (disposed()) throw new Error("Writer disposed")
            await storage.set({ [consentJobsKey]: ledger })
          },
          async setCompleted(record) {
            if (disposed()) throw new Error("Writer disposed")
            await storage.set({ [interimConversionKey]: record })
          }
        })
    },
    onFilterUncertainty: agreementBarrier,
    playlistRecovery: {
      host: deps.recovery ?? { kind: "unavailable" },
      readSync: permit =>
        readExactPlaylistSync(permit, async () => {
          if (disposed()) throw new Error("Writer disposed")
          const raw = await deps.sync.get()
          if (disposed()) throw new Error("Writer disposed")
          return raw
        }),
      execute: permit =>
        executeExactRetainedPlaylist(permit, {
          async setPlaylist(effect) {
            if (disposed()) throw new Error("Writer disposed")
            const items: JsonObject = { [documentKey(effect.key)]: effect.after }
            if (effect.history.after.kind === "present") items.sync = effect.history.after.raw
            await storage.set(items)
          },
          async setLedger(ledger) {
            if (disposed()) throw new Error("Writer disposed")
            await storage.set({ [consentJobsKey]: ledger })
          },
          async setCompleted(record) {
            if (disposed()) throw new Error("Writer disposed")
            await storage.set({ [interimConversionKey]: record })
          }
        })
    },
    onPlaylistUncertainty: agreementBarrier,
    observeRetainedAgreement: () => startup?.readInterimSnapshot() ?? Promise.resolve(undefined),
    executeRetainedAgreement: confirmRetainedAgreementInLane,
    executeRetainedV1Acceptance: permit =>
      executeExactRetainedV1Acceptance(permit, {
        async setAccepted(batch) {
          if (disposed()) throw new Error("Writer disposed")
          await storage.set(agreementJson(batch))
        }
      }),
    executeRetainedInstallation: permit =>
      executeExactRetainedInstallation(permit, {
        async setDocuments(effect) {
          if (disposed()) throw new Error("Writer disposed")
          const items: JsonObject = Object.fromEntries([...effect.documents.map(x => [x.path, x.document]), ...effect.caches.map(x => [x.path, x.data])])
          if (effect.schema.kind === "set") items.schema = effect.schema.value
          await storage.set(items)
        },
        async setLedger(ledger) {
          if (disposed()) throw new Error("Writer disposed")
          await storage.set({ [consentJobsKey]: ledger })
        },
        async setInstalled(record) {
          if (disposed()) throw new Error("Writer disposed")
          await storage.set({ [interimConversionKey]: agreementJson(record) })
        }
      }),
    executeRetainedInstallationAcceptance: permit =>
      executeExactRetainedInstallationAcceptance(permit, {
        async setAccepted(batch) {
          if (disposed()) throw new Error("Writer disposed")
          await storage.set(agreementJson(batch))
        }
      }),
    onRetainedInstallationUncertainty: agreementBarrier,
    onRetainedV1Uncertainty: agreementBarrier,
    observe: () => local.get(null),
    revision: () => ownerState.agreementRevision,
    stopped: disposed,
    async set(items) {
      if (disposed()) throw new Error("Writer disposed")
      await storage.set(items)
    },
    async execute(permit) {
      const exactLocal: LocalWriteStorage = {
        get: keys => local.get(keys),
        async set(items) {
          if (disposed()) throw new Error("Writer disposed")
          await storage.set(items)
        }
      }
      const exactRemoval: AccountRemovalHost =
        removalPort.kind === "unavailable"
          ? removalPort
          : {
              ...removalPort,
              async removeLocal(keys) {
                if (disposed()) throw new Error("Writer disposed")
                await removalPort.removeLocal(keys)
              },
              session: {
                get: () => removalPort.session.get(),
                async set(items) {
                  if (disposed()) throw new Error("Writer disposed")
                  await removalPort.session.set(items)
                },
                async remove(keys) {
                  if (disposed()) throw new Error("Writer disposed")
                  await removalPort.session.remove(keys)
                }
              }
            }
      ownerState.sessionRevision++
      return resumePendingAccountRemoval({
        ...removalDependencies,
        local: exactLocal,
        host: exactRemoval,
        sync: {
          async get() {
            if (disposed()) throw new Error("Writer disposed")
            const raw = await deps.sync.get()
            if (disposed()) throw new Error("Writer disposed")
            return raw
          }
        },
        authority: records => authority(records),
        recoveryPermit: permit
      })
    }
  })
  const writer: Pick<LocalFilterWriter, "readWithdrawnWork" | "recoverWithdrawnWork"> = {
    readWithdrawnWork(origin) {
      const caller = agreementOrigin(origin) ? freezeAgreement(origin) : origin
      return enqueue(() => consentRecovery.read(caller))
    },
    recoverWithdrawnWork(origin, input) {
      const caller = agreementOrigin(origin) ? freezeAgreement(origin) : origin
      return enqueue(() => consentRecovery.recover(caller, input))
    }
  }
  return { heldAgreement, heldAgree, writer }
}
