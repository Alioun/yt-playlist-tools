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
import { snapshot, repairedHistory, authority, type Owner } from "./owner-coordinator"
import type { UiOrigin, LocalWriteStorage, SettingsEvent, LocalFilterWriter } from "./local-filter-writer"
import { isJsonObject } from "../../shared/contracts/json"

/** Consent recovery: reviewing and recovering withdrawn work, and the held agreement it confirms first. */
export function createOwnerConsent(owner: Owner) {
  const { ownerStartup: startup, removalPort, importExecution } = owner

  async function heldObservation(): Promise<JsonObject | undefined> {
    const first = await owner.ownerLocal.get(null)
    if (!isJsonObject(first) || owner.ownerDisposed()) return
    const revision = owner.ownerState.agreementRevision,
      second = await owner.ownerLocal.get(null)
    if (!isJsonObject(second) || owner.ownerDisposed() || revision !== owner.ownerState.agreementRevision || !sameSyncJson(first, second)) return
    return snapshot(second)
  }
  async function heldAgreement(origin: UiOrigin): Promise<AgreementRead> {
    if (!agreementOrigin(origin)) return { kind: "invalid", field: "records" }
    if (owner.ownerDisposed()) return { kind: "unavailable", reason: "disposed" }
    try {
      const records = await heldObservation()
      if (!records) return { kind: "unavailable", reason: "stale" }
      const read = readConsentDevice(records, "review")
      if (read.kind !== "supported" || read.control?.state.kind === "withdrawing") return { kind: "unavailable", reason: read.kind === "newer-layout" ? "newer-layout" : "consent-held" }
      const review: AgreementReview = Object.freeze({ kind: "agreement-review" })
      owner.agreementReviews.set(review, { origin: snapshot(origin), records, revision: owner.ownerState.agreementRevision, retained: undefined, context: "existing", consumed: false })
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
    const capture = owner.agreementReviews.get(input.review),
      choice = parseAgreementChoice(input.choice),
      version = input.displayedVersion
    if (!capture || capture.consumed || !sameSyncJson(origin, capture.origin)) return Promise.resolve({ kind: "unavailable", reason: "stale" })
    capture.consumed = true
    if (choice.kind !== "disclosure") return Promise.resolve({ kind: "unavailable", reason: "consent-held" })
    return owner.ownerEnqueue(async () => {
      try {
        const records = await heldObservation()
        if (!records || capture.revision !== owner.ownerState.agreementRevision || !sameSyncJson(records, capture.records)) return { kind: "unavailable", reason: "stale" }
        const read = readConsentDevice(records, "review")
        if (read.kind !== "supported" || !read.control) return { kind: "unavailable", reason: "consent-held" }
        if (version !== CONSENT_VERSION) return { kind: "unavailable", reason: "newer-consent" }
        const items = agreementItems(read, owner.ownerDeps.now())
        if (!items || !isJsonObject(items.device.consent)) return { kind: "unavailable", reason: "consent-held" }
        const consent = readConsentDevice({ schema: records.schema!, ...items })
        if (consent.kind !== "supported" || !consent.device.consent) return { kind: "unavailable", reason: "consent-held" }
        if (owner.ownerDisposed()) return { kind: "unavailable", reason: "disposed" }
        let write: AgreementWrite = { kind: "resolved" }
        try {
          await owner.ownerStorage.set(items)
        } catch (error) {
          write = { kind: "rejected", error }
        }
        let after
        try {
          after = await owner.ownerLocal.get(null)
        } catch (error) {
          return { kind: "unconfirmed", stage: "consent-only", write, cause: { kind: "read-failed", error } }
        }
        if (owner.ownerDisposed()) return { kind: "unconfirmed", stage: "consent-only", write, cause: { kind: "stopped" } }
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
        if (owner.ownerDisposed()) throw new Error("Writer disposed")
        await owner.ownerStorage.set({ [consentJobsKey]: ledger })
      },
      async setConfirmed(record) {
        if (owner.ownerDisposed()) throw new Error("Writer disposed")
        await owner.ownerStorage.set({ [interimConversionKey]: owner.agreementJson(record) })
      }
    })
  }
  const consentRecovery = createConsentRecovery({
    async executeKeySettings(expected) {
      owner.ownerState.keyExecution?.revoke()
      if (owner.ownerDisposed() || owner.ownerAccess.pending("import", "feature", "reset") || owner.retainedHold(expected) || owner.ownerState.canonicalOwner.kind === "lost")
        return { kind: "unavailable", reason: "stale" }
      if (owner.ownerState.canonicalOwner.kind === "active" && !(await owner.canonicalCurrent(await owner.ownerStorage.get(null)))) return { kind: "unavailable", reason: "stale" }
      const current = await owner.ownerStorage.get(null)
      if (!isJsonObject(current) || !sameSyncJson(current, expected)) return { kind: "unavailable", reason: "stale" }
      const original = readKeySettingsProgress(expected[keySettingsProgressKey])
      if (original.kind !== "valid" || original.record.state !== "accepted") return { kind: "unavailable", reason: "stale" }
      const consent = readConsentDevice(expected)
      if (consent.kind !== "supported" || !consent.device.consent || (consent.control && consent.control.state.kind !== "agreed")) return { kind: "unavailable", reason: "startup" }
      const binding = { device: cacheDeviceAuthority(expected.device), state: expected["consent:state"] ?? null }
      const exact: LocalWriteStorage = {
        get: keys => owner.ownerStorage.get(keys),
        async set(items) {
          const before = await owner.ownerStorage.get(null)
          if (
            owner.ownerDisposed() ||
            !isJsonObject(before) ||
            !sameSyncJson(binding, { device: cacheDeviceAuthority(before.device), state: before["consent:state"] ?? null }) ||
            (owner.ownerState.canonicalOwner.kind === "active" && !(await owner.canonicalCurrent(before)))
          )
            throw Error("Key cleanup authority changed")
          if (Object.keys(items).some(name => name !== keySettingsProgressKey && name !== "sync" && !name.startsWith("doc:"))) throw Error("Key cleanup cannot write account authority")
          await owner.ownerStorage.set(items)
        }
      }
      owner.ownerAccess.enter("key")
      try {
        const result = await recoverKeySettings({ local: exact, stopped: owner.ownerDisposed }, expected, async record => {
          let history = record.before.sync
          if (consent.device.syncOn) {
            const remote = await owner.ownerSync.get()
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
          owner.ownerAccess.settle("key", false)
          const events: (SettingsEvent | SetupEvent)[] = [
            { kind: "settings-changed", source: "local" },
            ...keySettingsAccounts(original.record).map(acct => ({ kind: "setup-changed", source: "local", acct }) satisfies SetupEvent)
          ]
          for (const event of events) {
            for (const listener of [...owner.ownerViewListeners]) {
              try {
                listener(event)
              } catch {}
            }
            for (const listener of [...owner.settingsListeners]) {
              try {
                listener(event)
              } catch {}
            }
          }
        }
        return result
      } finally {
        owner.ownerAccess.leave("key")
      }
    },
    async executeFeatureSettings(expected) {
      if (owner.ownerDisposed() || owner.ownerAccess.pending("import", "reset") || owner.retainedHold(expected) || owner.ownerState.canonicalOwner.kind === "lost")
        return { kind: "unavailable", reason: "stale" }
      if (owner.ownerState.canonicalOwner.kind === "active" && !(await owner.canonicalCurrent(await owner.ownerStorage.get(null)))) return { kind: "unavailable", reason: "stale" }
      const current = await owner.ownerStorage.get(null)
      if (!isJsonObject(current) || !sameSyncJson(current, expected)) return { kind: "unavailable", reason: "stale" }
      const agreement = readConsentDevice(expected)
      if (agreement.kind !== "supported" || !agreement.device.consent || (agreement.control && agreement.control.state.kind !== "agreed")) return { kind: "unavailable", reason: "startup" }
      const consent = { device: cacheDeviceAuthority(expected.device), state: expected["consent:state"] ?? null }
      const exact: LocalWriteStorage = {
        get: keys => owner.ownerStorage.get(keys),
        async set(items) {
          const before = await owner.ownerStorage.get(null)
          if (
            owner.ownerDisposed() ||
            !isJsonObject(before) ||
            !sameSyncJson(consent, { device: cacheDeviceAuthority(before.device), state: before["consent:state"] ?? null }) ||
            (owner.ownerState.canonicalOwner.kind === "active" && !(await owner.canonicalCurrent(before)))
          )
            throw Error("Feature cleanup authority changed")
          await owner.ownerStorage.set(items)
        }
      }
      owner.ownerAccess.enter("feature")
      try {
        const result = await recoverFeatureProgress({ local: exact, stopped: owner.ownerDisposed }, expected)
        if (result.kind === "committed") {
          owner.ownerAccess.settle("feature", false)
          // Recovery publishes a confirmed fact. Startup readiness remains held until reconstruction.
          for (const listener of [...owner.ownerViewListeners]) {
            try {
              listener({ kind: "settings-changed", source: "local" })
            } catch {}
          }
          for (const listener of [...owner.settingsListeners]) {
            try {
              listener({ kind: "settings-changed", source: "local" })
            } catch {}
          }
        }
        return result
      } finally {
        owner.ownerAccess.leave("feature")
      }
    },
    async executeSyncReset(input) {
      if (
        owner.ownerDisposed() ||
        owner.ownerAccess.pending("import", "key", "feature") ||
        (owner.ownerState.canonicalOwner.kind !== "inactive" && !(await owner.canonicalCurrent(await owner.ownerStorage.get(null))))
      )
        return { kind: "reset-held", reason: "authority" }
      if (classifyRetainedAuthority(input.current).kind === "canonical-archive" && owner.ownerState.canonicalOwner.kind !== "active") return { kind: "reset-held", reason: "authority" }
      const authorized = await authorizeReceivedResetRecovery({ local: owner.ownerStorage, ...input, stopped: owner.ownerDisposed })
      if (authorized !== "authorized") return { kind: "reset-held", reason: "authority" }
      owner.ownerAccess.protocolHeld = false
      owner.ownerAccess.protocolClassified = true
      return owner.ownerCommands.receive.receiveResetInLane()
    },
    executeSettingsImport: permit => (importExecution ? owner.importTask(() => importExecution.recover(permit)) : Promise.resolve({ kind: "unavailable", reason: "cleanup-host" })),
    filterRecovery: {
      host: owner.ownerDeps.recovery ?? { kind: "unavailable" },
      readSync: permit =>
        readExactFilterSync(permit, async () => {
          if (owner.ownerDisposed()) throw new Error("Writer disposed")
          const raw = await owner.ownerDeps.sync.get()
          if (owner.ownerDisposed()) throw new Error("Writer disposed")
          return raw
        }),
      execute: permit =>
        executeExactRetainedFilter(permit, {
          async setFilter(effect) {
            if (owner.ownerDisposed()) throw new Error("Writer disposed")
            const items: JsonObject = { [documentKey(effect.key)]: effect.after }
            if (effect.history.after.kind === "present") items.sync = effect.history.after.raw
            await owner.ownerStorage.set(items)
          },
          async setLedger(ledger) {
            if (owner.ownerDisposed()) throw new Error("Writer disposed")
            await owner.ownerStorage.set({ [consentJobsKey]: ledger })
          },
          async setCompleted(record) {
            if (owner.ownerDisposed()) throw new Error("Writer disposed")
            await owner.ownerStorage.set({ [interimConversionKey]: record })
          }
        })
    },
    onFilterUncertainty: owner.agreementBarrier,
    playlistRecovery: {
      host: owner.ownerDeps.recovery ?? { kind: "unavailable" },
      readSync: permit =>
        readExactPlaylistSync(permit, async () => {
          if (owner.ownerDisposed()) throw new Error("Writer disposed")
          const raw = await owner.ownerDeps.sync.get()
          if (owner.ownerDisposed()) throw new Error("Writer disposed")
          return raw
        }),
      execute: permit =>
        executeExactRetainedPlaylist(permit, {
          async setPlaylist(effect) {
            if (owner.ownerDisposed()) throw new Error("Writer disposed")
            const items: JsonObject = { [documentKey(effect.key)]: effect.after }
            if (effect.history.after.kind === "present") items.sync = effect.history.after.raw
            await owner.ownerStorage.set(items)
          },
          async setLedger(ledger) {
            if (owner.ownerDisposed()) throw new Error("Writer disposed")
            await owner.ownerStorage.set({ [consentJobsKey]: ledger })
          },
          async setCompleted(record) {
            if (owner.ownerDisposed()) throw new Error("Writer disposed")
            await owner.ownerStorage.set({ [interimConversionKey]: record })
          }
        })
    },
    onPlaylistUncertainty: owner.agreementBarrier,
    observeRetainedAgreement: () => startup?.readInterimSnapshot() ?? Promise.resolve(undefined),
    executeRetainedAgreement: confirmRetainedAgreementInLane,
    executeRetainedV1Acceptance: permit =>
      executeExactRetainedV1Acceptance(permit, {
        async setAccepted(batch) {
          if (owner.ownerDisposed()) throw new Error("Writer disposed")
          await owner.ownerStorage.set(owner.agreementJson(batch))
        }
      }),
    executeRetainedInstallation: permit =>
      executeExactRetainedInstallation(permit, {
        async setDocuments(effect) {
          if (owner.ownerDisposed()) throw new Error("Writer disposed")
          const items: JsonObject = Object.fromEntries([...effect.documents.map(x => [x.path, x.document]), ...effect.caches.map(x => [x.path, x.data])])
          if (effect.schema.kind === "set") items.schema = effect.schema.value
          await owner.ownerStorage.set(items)
        },
        async setLedger(ledger) {
          if (owner.ownerDisposed()) throw new Error("Writer disposed")
          await owner.ownerStorage.set({ [consentJobsKey]: ledger })
        },
        async setInstalled(record) {
          if (owner.ownerDisposed()) throw new Error("Writer disposed")
          await owner.ownerStorage.set({ [interimConversionKey]: owner.agreementJson(record) })
        }
      }),
    executeRetainedInstallationAcceptance: permit =>
      executeExactRetainedInstallationAcceptance(permit, {
        async setAccepted(batch) {
          if (owner.ownerDisposed()) throw new Error("Writer disposed")
          await owner.ownerStorage.set(owner.agreementJson(batch))
        }
      }),
    onRetainedInstallationUncertainty: owner.agreementBarrier,
    onRetainedV1Uncertainty: owner.agreementBarrier,
    observe: () => owner.ownerLocal.get(null),
    revision: () => owner.ownerState.agreementRevision,
    stopped: owner.ownerDisposed,
    async set(items) {
      if (owner.ownerDisposed()) throw new Error("Writer disposed")
      await owner.ownerStorage.set(items)
    },
    async execute(permit) {
      const exactLocal: LocalWriteStorage = {
        get: keys => owner.ownerLocal.get(keys),
        async set(items) {
          if (owner.ownerDisposed()) throw new Error("Writer disposed")
          await owner.ownerStorage.set(items)
        }
      }
      const exactRemoval: AccountRemovalHost =
        removalPort.kind === "unavailable"
          ? removalPort
          : {
              ...removalPort,
              async removeLocal(keys) {
                if (owner.ownerDisposed()) throw new Error("Writer disposed")
                await removalPort.removeLocal(keys)
              },
              session: {
                get: () => removalPort.session.get(),
                async set(items) {
                  if (owner.ownerDisposed()) throw new Error("Writer disposed")
                  await removalPort.session.set(items)
                },
                async remove(keys) {
                  if (owner.ownerDisposed()) throw new Error("Writer disposed")
                  await removalPort.session.remove(keys)
                }
              }
            }
      owner.ownerState.sessionRevision++
      return resumePendingAccountRemoval({
        ...owner.removalDependencies,
        local: exactLocal,
        host: exactRemoval,
        sync: {
          async get() {
            if (owner.ownerDisposed()) throw new Error("Writer disposed")
            const raw = await owner.ownerDeps.sync.get()
            if (owner.ownerDisposed()) throw new Error("Writer disposed")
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
      return owner.ownerEnqueue(() => consentRecovery.read(caller))
    },
    recoverWithdrawnWork(origin, input) {
      const caller = agreementOrigin(origin) ? freezeAgreement(origin) : origin
      return owner.ownerEnqueue(() => consentRecovery.recover(caller, input))
    }
  }
  return { heldAgreement, heldAgree, writer }
}
