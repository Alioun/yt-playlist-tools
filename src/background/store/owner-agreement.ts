import { CONSENT_VERSION, DOCUMENT_VERSION, decodeDevice, decodeDocument, decodeSettings } from "../../shared/model"
import { readConsentDevice, agreementItems } from "./consent-withdrawal"
import { readInterimInstallationHistory, retainedInstallationDifference } from "./interim-installation"
import { joinStored, joinDocuments, selectJoinDocuments, type JoinAgreementFacts } from "./sync-join-persistence"
import { classifySyncJoin, syncJoinDecision } from "./sync-join-execution"
import {
  agreementOrigin,
  agreementAccess,
  detachAgreement,
  freezeAgreement,
  parseAgreementChoice,
  readCanonicalAgreement,
  prepareCanonicalAgreement,
  type AgreementRead,
  type AgreementInput,
  type AgreementResult,
  type AgreementReview,
  type AgreementUnavailable,
  type AgreementStage,
  type AgreementWrite
} from "./consent-agreement"
import { prepareFirstEditHistory } from "./first-edit-provenance"
import { isJsonValue, type JsonObject, isJsonObject } from "../../shared/contracts/json"
import { planSyncWrite, sameSyncJson } from "./sync-write-admission"
import type { Snapshot } from "../../shared/model/settings-view"
import { interimConversionKey, retainedAgreementDevice, isInterimCanonicalKey, isInterimSourceKey, type RetainedAgreementV2, type InterimPersistenceSnapshot } from "./interim-persistence"
import { pendingAccountRemovalKey } from "./account-removal-record"
import { recoveryRetained, recoveryHistory as readRecoveryHistory, retainedRecoveryDifference } from "./interim-recovery-record"
import { readRetainedCheckpoint } from "./interim-checkpoint"
import { retainedCheckpointDifference } from "./interim-retention"
import { snapshot, repairedHistory, type Owner } from "./owner-coordinator"
import type { UiOrigin, LocalFilterWriter } from "./local-filter-writer"

type AgreementObservation = { readonly kind: "observation"; readonly records: JsonObject; readonly retained: InterimPersistenceSnapshot | undefined }

/** Consent agreement: reading and recording the agreement, and resuming a retained one. */
export function createOwnerAgreement(owner: Owner) {
  const { ownerStartup: startup } = owner
  function agreementUnavailable(): AgreementUnavailable | undefined {
    if (owner.ownerDisposed()) return { kind: "unavailable", reason: "disposed" }
    if (owner.ownerAccess.protocolHeld) return { kind: "unavailable", reason: "consent-held" }
    if (owner.ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "stale" }
    if (owner.ownerState.initialization === "newer-layout") return { kind: "unavailable", reason: "newer-layout" }
    if (owner.ownerState.initialization === "interim-held") {
      if (
        !startup ||
        !owner.ownerState.interimResult ||
        !["retained-but-held", "retained-agreement", "pending-agreement", "pending-installation", "installed-interim", "confirmed-recovery", "pending-recovery"].includes(
          owner.ownerState.interimResult.kind
        )
      )
        return { kind: "unavailable", reason: "retention" }
    } else if (owner.ownerState.initialization !== "ok") return { kind: "unavailable", reason: "startup" }
  }
  async function observeAgreement(): Promise<AgreementObservation | Extract<AgreementRead, { kind: "invalid" }> | AgreementUnavailable> {
    const records = await owner.ownerLocal.get(null)
    const stopped = agreementUnavailable()
    if (stopped) return stopped
    if (!isJsonObject(records)) return { kind: "invalid", field: "records" }
    if (Object.hasOwn(records, pendingAccountRemovalKey)) return { kind: "unavailable", reason: "pending-removal" }
    if (owner.ownerAccess.joinHeld) return { kind: "unavailable", reason: "pending-join" }
    let retained: InterimPersistenceSnapshot | undefined
    if (startup) {
      const raw = await startup.readInterimSnapshot()
      if (!isJsonValue(raw)) {
        owner.ownerState.agreementRevision++
        return { kind: "invalid", field: "records" }
      }
      retained = detachAgreement(raw)
      const selected = (keep: (name: string) => boolean) => Object.fromEntries(Object.entries(records).filter(([name]) => keep(name)))
      const checkpoint = Object.hasOwn(records, interimConversionKey) ? { kind: "present", value: records[interimConversionKey] } : { kind: "absent" }
      if (
        !sameSyncJson(selected(isInterimSourceKey), retained.source as JsonObject) ||
        !sameSyncJson(selected(isInterimCanonicalKey), retained.canonical as JsonObject) ||
        !sameSyncJson(checkpoint as JsonObject, retained.checkpoint as JsonObject)
      ) {
        owner.ownerState.agreementRevision++
        return { kind: "unavailable", reason: "stale" }
      }
    }
    if (owner.ownerState.initialization === "interim-held") {
      if (!retained || !owner.ownerState.interimResult || !("checkpoint" in owner.ownerState.interimResult)) return { kind: "unavailable", reason: "retention" }
      const current = readRetainedCheckpoint(records[interimConversionKey])
      if (current.kind !== "valid" && current.kind !== "agreement" && current.kind !== "installation" && current.kind !== "recovery") return { kind: "unavailable", reason: "retention" }
      if (current.kind === "recovery") {
        const history = readRecoveryHistory(records)
        if (!history || retainedRecoveryDifference({ checkpoint: current.checkpoint, current: retained, history })) return { kind: "unavailable", reason: "retention" }
        if (!owner.agreementSame(owner.ownerState.interimResult.checkpoint, current.checkpoint)) return { kind: "unavailable", reason: "stale" }
        return agreementUnavailable() ?? { kind: "observation", records, retained }
      }
      const history = current.kind === "installation" ? readInterimInstallationHistory(records) : undefined
      if (
        current.kind === "installation"
          ? !history || history.kind !== "history" || retainedInstallationDifference({ checkpoint: current.checkpoint, current: retained, history: history.history })
          : retainedCheckpointDifference(current.checkpoint, retained)
      ) {
        owner.ownerState.agreementRevision++
        return { kind: "unavailable", reason: "retention" }
      }
      if (!owner.agreementSame(owner.ownerState.interimResult.checkpoint, current.checkpoint)) {
        owner.ownerState.agreementRevision++
        return { kind: "unavailable", reason: "stale" }
      }
    } else if (owner.retainedHold(records)) return { kind: "unavailable", reason: "retention" }
    return agreementUnavailable() ?? { kind: "observation", records, retained }
  }
  async function agreementSet(stage: AgreementStage, baseline: JsonObject, items: JsonObject): Promise<AgreementWrite | Exclude<AgreementResult, { kind: "committed" | "unchanged" }>> {
    const preflight = await observeAgreement()
    if (preflight.kind !== "observation" || !sameSyncJson(baseline, preflight.records)) return { kind: "unavailable", reason: "stale" }
    const stopped = agreementUnavailable()
    if (stopped) return stopped
    let write: AgreementWrite = { kind: "resolved" }
    try {
      await owner.ownerLocal.set(snapshot(items))
    } catch (error) {
      write = { kind: "rejected", error }
    }
    let observed: Readonly<Record<string, unknown>>
    try {
      observed = await owner.ownerLocal.get(null)
      if (startup) {
        const host = await startup.readInterimSnapshot()
        if (
          !isJsonValue(host) ||
          !isJsonObject(observed) ||
          !sameSyncJson(Object.fromEntries(Object.entries(observed).filter(([key]) => isInterimSourceKey(key))), host.source as JsonObject) ||
          !sameSyncJson(Object.fromEntries(Object.entries(observed).filter(([key]) => isInterimCanonicalKey(key))), host.canonical as JsonObject) ||
          !sameSyncJson(
            (Object.hasOwn(observed, interimConversionKey) ? { kind: "present", value: observed[interimConversionKey] } : { kind: "absent" }) as JsonObject,
            host.checkpoint as JsonObject
          ) ||
          (owner.ownerState.initialization === "interim-held" &&
            owner.ownerState.interimResult &&
            "checkpoint" in owner.ownerState.interimResult &&
            (!sameSyncJson(owner.ownerCommands.authority.retainedOriginal(owner.ownerState.interimResult.checkpoint).historicalAuthorization, host.historicalAuthorization) ||
              !sameSyncJson(owner.ownerCommands.authority.retainedOriginal(owner.ownerState.interimResult.checkpoint).priorCredentialPresence, host.priorCredentialPresence)))
        ) {
          owner.agreementBarrier()
          return { kind: "unconfirmed", stage, write, cause: { kind: "readback" } }
        }
      }
    } catch (error) {
      owner.agreementBarrier()
      return { kind: "unconfirmed", stage, write, cause: { kind: "read-failed", error } }
    }
    if (owner.ownerDisposed()) {
      owner.agreementBarrier()
      return { kind: "unconfirmed", stage, write, cause: { kind: "stopped" } }
    }
    if (isJsonObject(observed) && sameSyncJson({ ...baseline, ...items }, observed)) return write
    if (write.kind === "rejected" && isJsonObject(observed) && sameSyncJson(baseline, observed)) return { kind: "failed", stage, write }
    owner.agreementBarrier()
    return { kind: "unconfirmed", stage, write, cause: { kind: "readback" } }
  }
  function savedRetained(checkpoint: Snapshot<RetainedAgreementV2>) {
    owner.ownerState.interimResult = { kind: checkpoint.agreement.kind === "accepted" ? "pending-agreement" : "retained-agreement", checkpoint }
  }
  async function finishRetainedAgreement(baseline: JsonObject, checkpoint: Snapshot<RetainedAgreementV2>, mutations: { stage: AgreementStage; write: AgreementWrite }[]): Promise<AgreementResult> {
    const consent = checkpoint.agreement.effect.consent
    const device = owner.agreementJson(Object.getOwnPropertyDescriptor(checkpoint.agreement.effect, "device")?.value)
    if (checkpoint.agreement.kind === "confirmed") return { kind: "unchanged", reason: "already-agreed", consent: { ...consent }, activation: "held" }

    if (!Object.hasOwn(baseline, "device") || !owner.agreementSame(baseline.device, device)) {
      const write = await agreementSet("device", baseline, { device: snapshot(device) })
      if (write.kind !== "resolved" && write.kind !== "rejected") return write
      mutations.push({ stage: "device", write })
      baseline = { ...baseline, device: snapshot(device) }
    }
    const confirmed = { ...owner.agreementJson(checkpoint), agreement: { kind: "confirmed", effect: { consent: { ...consent }, device } } }
    if (!isJsonObject(confirmed)) return { kind: "refused", reason: "invalid" }
    const write = await agreementSet("record", baseline, { [interimConversionKey]: confirmed })
    if (write.kind !== "resolved" && write.kind !== "rejected") return write
    mutations.push({ stage: "record", write })
    const read = readRetainedCheckpoint(confirmed)
    if (read.kind !== "agreement") throw new TypeError("Invalid confirmed agreement")
    savedRetained(read.checkpoint)
    return { kind: "committed", consent: { ...consent }, settingsChanged: false, blocked: [], applications: [], mutations, activation: "held" }
  }
  async function readAgreement(origin: UiOrigin): Promise<AgreementRead> {
    if (owner.ownerAccess.protocolHeld || owner.ownerAccess.pending("feature", "key")) return owner.ownerEnqueue(() => owner.ownerCommands.consent.heldAgreement(origin))
    const stopped = agreementUnavailable()
    if (stopped) return stopped
    if (!agreementOrigin(origin)) return { kind: "invalid", field: "records" }
    const caller = snapshot(origin)
    return owner.ownerEnqueue(async () => {
      const stopped = agreementUnavailable()
      if (stopped) return stopped
      try {
        const current = await observeAgreement()
        if (owner.ownerAccess.protocolHeld) return owner.ownerCommands.consent.heldAgreement(origin)
        if (current.kind !== "observation") return current
        const { records, retained } = current
        let presentation: Extract<AgreementRead, { kind: "review" }>["presentation"]
        if (owner.ownerState.initialization === "interim-held") {
          const read = readRetainedCheckpoint(records[interimConversionKey])
          if (read.kind === "recovery") return { kind: "unavailable", reason: "retention" }
          if (read.kind === "installation") {
            if (read.checkpoint.installation.kind !== "installed") return { kind: "unavailable", reason: "retention" }
            const next = await observeAgreement()
            const stopped = agreementUnavailable()
            if (stopped) return stopped
            if (next.kind !== "observation" || !owner.agreementSame(current, next)) return { kind: "unavailable", reason: "stale" }
          }
          if (read.kind !== "valid" && read.kind !== "agreement" && read.kind !== "installation") return { kind: "unavailable", reason: "retention" }
          if (read.kind === "agreement" && read.checkpoint.agreement.kind === "accepted")
            return { kind: "pending", consent: freezeAgreement(read.checkpoint.agreement.effect.consent), action: "resume-retained-agreement", activation: "held" }
          const original = recoveryRetained(read.checkpoint)
          const device = Object.hasOwn(records, "device") ? records.device : undefined
          if (device !== undefined && (!isJsonObject(device) || !["id", "consent", "syncOn"].every(key => Object.hasOwn(device, key)))) return { kind: "invalid", field: "device" }
          let consent = null
          if (device !== undefined) {
            const decoded = decodeDevice(device)
            if (decoded.consent && decoded.consent.v > CONSENT_VERSION) return { kind: "unavailable", reason: "newer-consent" }
            consent = decoded.consent
          }
          const outcome = original.outcome
          presentation = {
            kind: "retained",
            consent,
            historicalAuthorization: original.historicalAuthorization,
            priorCredentialPresence: original.priorCredentialPresence,
            recovery: original.recovery,
            agreement: read.kind === "agreement" || read.kind === "installation" ? "confirmed" : "required",
            activation: "held",
            details: outcome.kind === "blocked" ? { kind: "blocked" } : { kind: "available", percentage: outcome.note.percentage, feedback: outcome.note.feedback, globals: outcome.note.globals.kind }
          }
        } else {
          const state = readCanonicalAgreement(records)
          if (state.kind !== "canonical-state") return state
          presentation = { kind: "canonical", consent: state.device?.consent ?? null, note: state.device?.upgradeNote ?? null, settings: state.settings, syncOn: state.device?.syncOn ?? false }
        }
        const review: AgreementReview = Object.freeze({ kind: "agreement-review" })
        owner.agreementReviews.set(review, {
          origin: caller,
          records: snapshot(records),
          revision: owner.ownerState.agreementRevision,
          retained,
          context: owner.ownerState.agreementContext,
          consumed: false
        })
        return { kind: "review", version: CONSENT_VERSION, review, presentation: freezeAgreement(presentation) }
      } catch {
        return { kind: "unavailable", reason: "stale" }
      }
    })
  }
  function agree(origin: UiOrigin, input: AgreementInput): Promise<AgreementResult> {
    if (owner.ownerAccess.protocolHeld || owner.ownerAccess.pending("feature", "key")) return owner.ownerCommands.consent.heldAgree(origin, input)
    const accessDescriptor = input && typeof input === "object" ? Object.getOwnPropertyDescriptor(input, "access") : undefined
    const access = Promise.resolve(accessDescriptor && "value" in accessDescriptor ? accessDescriptor.value : undefined).then(
      value => ({ kind: "observed", value: agreementAccess(value) ? detachAgreement(value) : undefined }) as const,
      error => ({ kind: "rejected", error }) as const
    )
    let at: number
    try {
      at =
        owner.ownerState.initialization === "interim-held" && owner.ownerState.interimResult && "checkpoint" in owner.ownerState.interimResult && owner.ownerState.interimResult.checkpoint.v === 3
          ? owner.ownerState.interimResult.checkpoint.agreed.agreement.effect.consent.at
          : owner.ownerDeps.now()
    } catch (error) {
      return Promise.resolve({ kind: "failed", stage: "before-set", error })
    }
    const version = CONSENT_VERSION
    const stopped = agreementUnavailable()
    if (stopped) return Promise.resolve(stopped)
    if (
      !agreementOrigin(origin) ||
      !Number.isSafeInteger(at) ||
      at < 0 ||
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Reflect.ownKeys(input).length !== 4 ||
      Reflect.ownKeys(input).some(
        key => typeof key !== "string" || !["review", "displayedVersion", "choice", "access"].includes(key) || !("value" in (Object.getOwnPropertyDescriptor(input, key) ?? {}))
      )
    )
      return Promise.resolve({ kind: "refused", reason: "invalid" })
    const choice = parseAgreementChoice(input.choice),
      displayedVersion = input.displayedVersion
    if (choice.kind === "unavailable" || choice.kind === "refused") return Promise.resolve(choice)
    const caller = snapshot(origin),
      captured = owner.agreementReviews.get(input.review)
    if (!captured || !sameSyncJson(caller, captured.origin)) return Promise.resolve({ kind: "unavailable", reason: "stale" })
    if (Object.hasOwn(captured.records, "consent:state") && (choice.kind === "first-run" || choice.kind === "upgrade-note") && choice.syncOn)
      return Promise.resolve({ kind: "unavailable", reason: "consent-held" })
    const joining = (choice.kind === "first-run" || choice.kind === "upgrade-note") && choice.syncOn && choice.join.kind === "prepare" ? owner.ownerCommands.join.beginJoin(origin, true) : undefined
    return (joining ? joining.result : Promise.resolve(undefined)).then(joinPreparation =>
      owner.ownerEnqueue(async () => {
        const stopped = agreementUnavailable()
        if (stopped) return stopped
        const permission = await access
        if (permission.kind === "rejected") return { kind: "failed", stage: "before-set", error: permission.error }
        if (!agreementAccess(permission.value)) return { kind: "refused", reason: "invalid" }
        const observedAccess = detachAgreement(permission.value)
        const action = { choice, access: observedAccess, displayedVersion }
        if (!isJsonObject(action)) return { kind: "refused", reason: "invalid" }
        try {
          const current = await observeAgreement()
          if (current.kind !== "observation") return current.kind === "invalid" ? { kind: "refused", reason: "invalid" } : current
          if (captured.terminal) {
            if (captured.terminal.revision === owner.ownerState.agreementRevision && sameSyncJson(action, captured.terminal.action) && sameSyncJson(current.records, captured.terminal.after))
              return { kind: "unchanged", reason: "already-agreed", consent: captured.terminal.result.consent, activation: captured.terminal.result.activation }
            return { kind: "unavailable", reason: "stale" }
          }
          if (
            captured.consumed ||
            captured.revision !== owner.ownerState.agreementRevision ||
            !sameSyncJson(captured.records, current.records) ||
            (captured.retained && (!current.retained || !isJsonValue(current.retained) || !sameSyncJson(captured.retained as JsonObject, current.retained)))
          )
            return { kind: "unavailable", reason: "stale" }
          if (displayedVersion !== version) return { kind: "unavailable", reason: "newer-consent" }
          if (!((choice.kind === "first-run" || choice.kind === "upgrade-note") && choice.syncOn)) captured.consumed = true
          const protocol = Object.hasOwn(current.records, "consent:state") ? readConsentDevice(current.records) : undefined
          const paired = protocol?.kind === "supported" ? agreementItems(protocol, at) : undefined
          if (protocol && !paired) return { kind: "unavailable", reason: "consent-held" }
          let consent = { v: version, at }
          if (paired?.["consent:state"].state.kind === "agreed") consent = paired["consent:state"].state.current
          let result: AgreementResult
          let terminalAfter: JsonObject | undefined
          if (owner.ownerState.initialization === "interim-held") {
            if (choice.kind !== "retained-disclosure") return { kind: "unavailable", reason: "retention" }
            const read = readRetainedCheckpoint(current.records[interimConversionKey])
            if (read.kind === "recovery") return { kind: "unavailable", reason: "retention" }
            if (read.kind === "installation") {
              const revision = owner.ownerState.agreementRevision,
                next = await observeAgreement()
              const stopped = agreementUnavailable()
              if (stopped) return stopped
              if (next.kind !== "observation" || revision !== owner.ownerState.agreementRevision || !owner.agreementSame(current, next)) return { kind: "unavailable", reason: "stale" }
              return read.checkpoint.installation.kind === "installed"
                ? { kind: "unchanged", reason: "already-agreed", consent: freezeAgreement(read.checkpoint.agreed.agreement.effect.consent), activation: "held" }
                : { kind: "unavailable", reason: "retention" }
            }
            if (read.kind === "agreement") {
              if (read.checkpoint.agreement.kind !== "confirmed") return { kind: "unavailable", reason: "pending-agreement" }
              const result = { kind: "unchanged", reason: "already-agreed", consent: { ...read.checkpoint.agreement.effect.consent }, activation: "held" } as const
              captured.terminal = { revision: owner.ownerState.agreementRevision, action: snapshot(action), after: snapshot(current.records), result: freezeAgreement(result) }
              return result
            }
            if (read.kind !== "valid") return { kind: "unavailable", reason: "retention" }
            const device = retainedAgreementDevice(read.checkpoint, consent)
            if (!device) return { kind: "refused", reason: "invalid" }
            const accepted: JsonObject = { v: 2, kind: "retained-interim", retained: owner.agreementJson(read.checkpoint), agreement: { kind: "accepted", effect: { consent, device } } }
            if (!isJsonObject(accepted)) return { kind: "refused", reason: "invalid" }
            const validated = readRetainedCheckpoint(accepted)
            if (validated.kind !== "agreement") return { kind: "refused", reason: "invalid" }
            const write = await agreementSet("accept", current.records, { [interimConversionKey]: accepted })
            if (write.kind !== "resolved" && write.kind !== "rejected") return write
            savedRetained(validated.checkpoint)
            result = await finishRetainedAgreement({ ...current.records, [interimConversionKey]: accepted }, validated.checkpoint, [{ stage: "accept", write }])
            if (result.kind === "committed") terminalAfter = { ...current.records, device, [interimConversionKey]: { ...accepted, agreement: { kind: "confirmed", effect: { consent, device } } } }
          } else {
            if (choice.kind === "retained-disclosure") return { kind: "unavailable", reason: "retention" }
            if ((choice.kind === "first-run" && captured.context !== "first-run") || (choice.kind === "upgrade-note" && captured.context !== "upgrade-note"))
              return { kind: "unavailable", reason: "startup" }
            const state = readCanonicalAgreement(current.records)
            if (state.kind !== "canonical-state") return state.kind === "invalid" ? { kind: "refused", reason: "invalid" } : state
            if (state.device?.upgradeNote?.state === "pending" && choice.kind !== "upgrade-note") return { kind: "unavailable", reason: "upgrade-note" }
            if ((choice.kind === "first-run" || choice.kind === "upgrade-note") && choice.syncOn) {
              if (joinPreparation && joinPreparation.kind !== "automatic") return joinPreparation.kind === "cancelled" ? { kind: "unavailable", reason: "stale" } : joinPreparation
              const review = choice.join.kind === "answer" ? choice.join.review : joinPreparation?.kind === "automatic" ? joinPreparation.review : undefined
              if (!review || !owner.agreementCreation) return { kind: "unavailable", reason: "creation-context" }
              const joinCapture = await owner.ownerCommands.join.validateJoinCapture(caller, review, true)
              if (!joinCapture || (choice.join.kind === "answer" && joinCapture.classification !== "choice-required")) return { kind: "unavailable", reason: "stale" }
              const side = choice.join.kind === "answer" ? choice.join.choice : undefined
              const decision = syncJoinDecision(classifySyncJoin(joinCapture.local, joinCapture.remote), side)
              if (!decision) return { kind: "unavailable", reason: "stale" }
              const selected = selectJoinDocuments({ localDocuments: joinDocuments(joinCapture.local), remoteDocuments: joinCapture.remote.documents, decision }, (_key, raw) => raw).find(
                x => x.key.kind === "settings"
              )?.document
              const reviewed = { ...current.records }
              if (selected !== undefined) reviewed["doc:settings"] = selected
              const selectedState = readCanonicalAgreement(reviewed)
              if (selectedState.kind !== "canonical-state") return { kind: "refused", reason: "invalid" }
              const plan = prepareCanonicalAgreement({ records: reviewed, state: selectedState, choice, access: observedAccess, consent, context: owner.agreementCreation })
              if (plan.kind !== "prepared") return plan
              const facts: JoinAgreementFacts =
                choice.kind === "first-run"
                  ? { kind: choice.kind, selected: choice.selected, access: observedAccess, consent, context: owner.agreementCreation, reservedUnclaimed: joinStored(current.records, "unclaimed") }
                  : {
                      kind: choice.kind,
                      selected: choice.selected,
                      percentage: choice.percentage,
                      access: observedAccess,
                      consent,
                      context: owner.agreementCreation,
                      reservedUnclaimed: joinStored(current.records, "unclaimed")
                    }
              const joined = await owner.ownerCommands.join.acceptJoin(joinCapture, side, facts, at)
              if (joined.kind === "cancelled") return { kind: "unavailable", reason: "stale" }
              if (joined.kind !== "committed") return joined
              captured.consumed = true
              return { kind: "joined", consent, join: joined, activation: "ordinary-gates", settingsChanged: plan.settings !== undefined, applications: plan.applications, blocked: plan.blocked }
            }
            const plan = prepareCanonicalAgreement({ records: current.records, state, choice, access: observedAccess, consent, context: owner.agreementCreation })
            if (plan.kind !== "prepared") return plan
            const items: JsonObject = { device: plan.device }
            if (paired) items["consent:state"] = paired["consent:state"]
            if (plan.settings) {
              const raw = current.records["doc:settings"]
              const envelope: JsonObject = { ...(isJsonObject(raw) ? raw : {}), v: DOCUMENT_VERSION, gen: owner.ownerDeps.generation(), at, by: plan.device.id!, data: plan.settings }
              delete envelope.deleted
              if (decodeDocument(envelope, decodeSettings).kind !== "value") return { kind: "refused", reason: "invalid" }
              items["doc:settings"] = envelope
              if (state.device?.syncOn) {
                const admission = planSyncWrite({
                  local: current.records,
                  sync: await owner.ownerSync.get(),
                  intent: { kind: "changed-batch", documents: [{ key: { kind: "settings" }, document: envelope }] }
                })
                if (admission.kind === "refused") return admission
                if (admission.kind !== "planned" || !isJsonObject(current.records.sync)) return { kind: "unavailable", reason: "sync-writer-required" }
                const repaired = repairedHistory(current.records.sync, admission.repairs)
                if (repaired) items.sync = repaired
              }
              const history = prepareFirstEditHistory({
                history: Object.hasOwn(current.records, "sync") ? { kind: "present", raw: items.sync ?? current.records.sync } : { kind: "absent" },
                syncOn: state.device?.syncOn ?? false
              })
              if (history.kind === "unavailable") return { kind: "unavailable", reason: "sync-writer-required" }
              if (history.kind === "set") items.sync = history.sync
            } else if (choice.kind !== "disclosure" && state.device?.syncOn) {
              const admission = planSyncWrite({ local: current.records, sync: await owner.ownerSync.get(), intent: { kind: "unchanged", key: { kind: "settings" } } })
              if (admission.kind === "refused") return admission
              if (admission.kind === "unavailable") return { kind: "unavailable", reason: "sync-writer-required" }
            }
            if (!plan.settings && state.device?.consent?.v === version && state.device.upgradeNote?.state !== "pending") {
              const result = { kind: "unchanged", reason: "already-agreed", consent: { ...state.device.consent }, activation: "ordinary-gates" } as const
              captured.terminal = { revision: owner.ownerState.agreementRevision, action: snapshot(action), after: snapshot(current.records), result: freezeAgreement(result) }
              return result
            }
            if (plan.clearProgress)
              for (const [key, value] of Object.entries(current.records)) {
                if (!key.startsWith("progress:")) continue
                if (!/^progress:[A-Za-z0-9_-]{16}:(?:[0-9]|1[0-5])$/.test(key) || !isJsonObject(value)) return { kind: "refused", reason: "invalid" }
                items[key] = {}
              }
            const write = await agreementSet("canonical", current.records, items)
            if (write.kind !== "resolved" && write.kind !== "rejected") return write
            result = {
              kind: "committed",
              consent,
              settingsChanged: plan.settings !== undefined,
              blocked: plan.blocked,
              applications: plan.applications,
              mutations: [{ stage: "canonical", write }],
              activation: "ordinary-gates"
            }
            terminalAfter = { ...current.records, ...items }
            if (plan.settings) owner.emitSettings("local")
          }
          if (result.kind === "committed") {
            const after = terminalAfter
            if (!after || owner.ownerDisposed()) {
              owner.agreementBarrier()
              return {
                kind: "unconfirmed",
                stage: owner.ownerState.initialization === "interim-held" ? "record" : "canonical",
                write: result.mutations.at(-1)?.write ?? { kind: "resolved" },
                cause: { kind: "stopped" }
              }
            }
            captured.terminal = { revision: owner.ownerState.agreementRevision, action: snapshot(action), after: snapshot(after), result: freezeAgreement(result) }
          }
          return result
        } catch (error) {
          return { kind: "failed", stage: "before-set", error }
        }
      })
    )
  }
  function resumeRetainedAgreement(origin: UiOrigin): Promise<AgreementResult> {
    const blocked = agreementUnavailable()
    if (blocked) return Promise.resolve(blocked)
    if (!agreementOrigin(origin)) return Promise.resolve({ kind: "refused", reason: "invalid" })
    if (!startup || owner.ownerState.initialization !== "interim-held") return Promise.resolve({ kind: "unavailable", reason: "retention" })
    return owner.ownerEnqueue(async () => {
      const blocked = agreementUnavailable()
      if (blocked) return blocked
      try {
        const current = await observeAgreement()
        if (current.kind !== "observation") return current.kind === "invalid" ? { kind: "refused", reason: "invalid" } : current
        const read = readRetainedCheckpoint(current.records[interimConversionKey])
        if (read.kind === "recovery") return { kind: "unavailable", reason: "retention" }
        if (read.kind === "installation") {
          const next = await observeAgreement()
          const stopped = agreementUnavailable()
          if (stopped) return stopped
          if (next.kind !== "observation" || !owner.agreementSame(current, next)) return { kind: "unavailable", reason: "stale" }
          return read.checkpoint.installation.kind === "installed"
            ? { kind: "unchanged", reason: "already-agreed", consent: freezeAgreement(read.checkpoint.agreed.agreement.effect.consent), activation: "held" }
            : { kind: "unavailable", reason: "retention" }
        }
        if (read.kind !== "agreement") return { kind: "unavailable", reason: "pending-agreement" }
        return await finishRetainedAgreement(current.records, read.checkpoint, [])
      } catch (error) {
        return { kind: "failed", stage: "before-set", error }
      }
    })
  }
  const writer: Pick<LocalFilterWriter, "readAgreement" | "agree" | "resumeRetainedAgreement"> = {
    readAgreement,
    agree,
    resumeRetainedAgreement
  }
  return { observeAgreement, writer }
}
