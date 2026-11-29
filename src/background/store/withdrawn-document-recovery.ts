import { isJsonValue, type JsonObject } from "../../shared/contracts/json"
import { documentKey } from "../../shared/model"
import type { Origin } from "../../shared/contracts/results"
import { agreementOrigin, detachAgreement, type AgreementWrite } from "./consent-agreement"
import { consentObject, readConsentDevice, sameConsentValue as same, freezeConsentValue, type Agreement } from "./consent-withdrawal"
import type { RecoveryHost } from "./interim-recovery-execution"
import { interimConversionKey, type InterimPersistenceSnapshot } from "./interim-persistence"
import type { ClaimAuthority } from "./local-claim-writer"
import { recoveryHistory, type PlaylistRestoreEffect, type FilterReplacementEffect } from "./interim-recovery-record"
import {
  completedFilterRecord,
  completedPlaylistRecord,
  parsedFilterKey,
  parsedPlaylistKey,
  type RetainedFilterJobIdentity,
  type CompletedFilterRecord,
  type RetainedPlaylistJobIdentity,
  type CompletedPlaylistRecord,
  type AcceptedFilterRecord,
  type AcceptedPlaylistRecord,
  type RegisteredDocumentWitness
} from "./withdrawn-document-record"
import { consentJobsKey, retainedLedgerFor, retainedFilterJob, retainedPlaylistJob, replaceJob, type ConsentJob, type ConsentJobs, type Permission } from "./consent-jobs"
import {
  withdrawnFilterDifference,
  localSnapshot,
  withdrawnFilterSelection,
  withdrawnPlaylistDifference,
  withdrawnPlaylistSelection,
  type RetainedFilterView,
  type RetainedPlaylistView
} from "./consent-work"
import {
  observe,
  stop,
  authorize as authorizeAccount,
  authorizePlaylist,
  readPlaylistAccounts,
  failure,
  validateSyncedDocument,
  confirmDocumentObservation,
  ObservationError,
  type Observation,
  type ObservationFailure,
  type ObservationSource,
  type AuthorityTracker,
  type PlaylistAuthorityTracker
} from "./withdrawn-document-observation"

type UiOrigin = Extract<Origin, { kind: "ui" }>
export type DocumentRecoveryStage = "register" | "prepare" | "authorize" | "documents" | "retire" | "record" | "done"
type Revision = { readonly owner: number; readonly authority: number; readonly snapshot: number }
type DocumentRecoveryMutation = { readonly stage: DocumentRecoveryStage; readonly write: AgreementWrite; readonly observed: { readonly before: Revision; readonly after: Revision } }
type ConfirmedExecution<Identity> = {
  readonly kind: "confirmed"
  readonly identity: Identity
  readonly original: Agreement
  readonly current: Agreement
  readonly activation: "held"
  readonly mutations: readonly DocumentRecoveryMutation[]
}
type RetainedDocumentExecution<Identity> =
  | ConfirmedExecution<Identity>
  | {
      readonly kind: "failed"
      readonly identity: Identity
      readonly stage: DocumentRecoveryStage
      readonly write: Extract<AgreementWrite, { kind: "rejected" }>
      readonly mutations: readonly DocumentRecoveryMutation[]
    }
  | {
      readonly kind: "unconfirmed"
      readonly identity: Identity
      readonly stage: DocumentRecoveryStage
      readonly write: AgreementWrite
      readonly observation: ObservationFailure
      readonly mutations: readonly DocumentRecoveryMutation[]
    }
  | { readonly kind: "unavailable"; readonly identity: Identity; readonly reason: "stale" | "disposed"; readonly mutations: readonly [] }
  | { readonly kind: "preflight-failed"; readonly identity: Identity; readonly error: unknown; readonly mutations: readonly [] }
type TerminalPorts<Completed> = { setLedger(ledger: ConsentJobs): Promise<void>; setCompleted(record: Completed): Promise<void> }

export type RetainedFilterExecution = RetainedDocumentExecution<RetainedFilterJobIdentity>
export type FilterTerminalPorts = TerminalPorts<CompletedFilterRecord>
export type FilterRecoveryPorts = FilterTerminalPorts & { setFilter(effect: FilterReplacementEffect): Promise<void> }
const exactFilter = Symbol("exact-retained-filter")
export type ExactRetainedFilterPermit = { readonly [exactFilter]: true }

export type RetainedPlaylistExecution = RetainedDocumentExecution<RetainedPlaylistJobIdentity>
export type PlaylistTerminalPorts = TerminalPorts<CompletedPlaylistRecord>
export type PlaylistRecoveryPorts = PlaylistTerminalPorts & { setPlaylist(effect: PlaylistRestoreEffect): Promise<void> }
const exactPlaylist = Symbol("exact-retained-playlist")
export type ExactRetainedPlaylistPermit = { readonly [exactPlaylist]: true }

function json(raw: unknown): JsonObject {
  if (!consentObject(raw)) throw new TypeError("Expected complete JSON object")
  return detachAgreement(raw)
}
function ledgerFor(records: JsonObject, deviceId: string): ConsentJobs {
  const ledger = retainedLedgerFor(records, deviceId)
  if (!ledger) throw new TypeError("Invalid filter ledger")
  return ledger
}

type DocumentTypes = {
  readonly identity: RetainedFilterJobIdentity | RetainedPlaylistJobIdentity
  readonly effect: FilterReplacementEffect | PlaylistRestoreEffect
  readonly completed: CompletedFilterRecord | CompletedPlaylistRecord
  readonly permit: ExactRetainedFilterPermit | ExactRetainedPlaylistPermit
  readonly tracker: AuthorityTracker | PlaylistAuthorityTracker
}
type FilterDocument = {
  readonly identity: RetainedFilterJobIdentity
  readonly effect: FilterReplacementEffect
  readonly completed: CompletedFilterRecord
  readonly permit: ExactRetainedFilterPermit
  readonly tracker: AuthorityTracker
}
type PlaylistDocument = {
  readonly identity: RetainedPlaylistJobIdentity
  readonly effect: PlaylistRestoreEffect
  readonly completed: CompletedPlaylistRecord
  readonly permit: ExactRetainedPlaylistPermit
  readonly tracker: PlaylistAuthorityTracker
}
type DocumentView<Identity> = { readonly identity: Identity; readonly current: Agreement; readonly progress: "accepted" | "terminal"; readonly registration: "unregistered" | "registered" }
type DocumentJob<Identity> = { readonly identity: Identity } & (
  | { readonly progress: { readonly kind: "accepted" }; readonly permission: Extract<Permission, { kind: "held" | "prepared" | "armed" }> }
  | { readonly progress: { readonly kind: "terminal" }; readonly permission: Exclude<Permission, { kind: "held" }> }
)

type Dependencies<D extends DocumentTypes> = {
  observe(): Promise<Readonly<Record<string, unknown>>>
  observeRetainedAgreement?(): Promise<InterimPersistenceSnapshot | undefined>
  revision(): number
  stopped(): boolean
  uncertainty(): void
  set(items: JsonObject): Promise<void>
  readonly host: RecoveryHost
  readSync(permit: D["permit"]): Promise<unknown>
  execute(permit: D["permit"]): Promise<RetainedDocumentExecution<D["identity"]>>
}
type Capture = { readonly origin: UiOrigin; readonly records: JsonObject; readonly revision: number }
type ObservedDependencies<D extends DocumentTypes> = Dependencies<D> & {
  observationEpoch(): number
  allowSnapshots(records?: JsonObject, accepted?: AcceptedFilterRecord | AcceptedPlaylistRecord): void
}

type AuthorityPolicy<D extends DocumentTypes> = {
  tracker(): D["tracker"]
  authorize(deps: Pick<ObservationSource, "host" | "stopped">, identity: D["identity"], tracker: D["tracker"]): Promise<ClaimAuthority>
  /** Reads authority while the user reviews. A policy with a review refuses recovery once the authority revision moves past what the review saw. */
  readonly review: ((deps: Pick<ObservationSource, "host" | "stopped">, tracker: D["tracker"]) => Promise<unknown>) | undefined
  /** "executor" admits sync only at the executor's stages. "every-write" admits it around every write and in the completion check, so the permit reads sync for the whole attempt. */
  readonly syncAdmission: "executor" | "every-write"
}
/** A filter belongs to one account, so each check reads that account's singular authority. */
const filterAuthority: AuthorityPolicy<FilterDocument> = {
  tracker: () => ({ revision: 0 }),
  authorize(deps, identity, tracker) {
    const { key } = parsedFilterKey(identity.operation.record)
    return authorizeAccount(deps, key.acct, key.playlist, tracker)
  },
  review: undefined,
  syncAdmission: "executor"
}
/** A playlist restore checks the browser's plural account set, from the review on. */
const playlistAuthority: AuthorityPolicy<PlaylistDocument> = {
  tracker: () => ({ revision: 0 }),
  authorize(deps, identity, tracker) {
    const { key, playlist } = parsedPlaylistKey(identity.operation.record)
    return authorizePlaylist(deps, key.acct, playlist, tracker)
  },
  review: readPlaylistAccounts,
  syncAdmission: "every-write"
}

type DocumentKind<D extends DocumentTypes, View extends DocumentView<D["identity"]> = DocumentView<D["identity"]>> = {
  readonly name: "filter" | "playlist"
  readonly authority: AuthorityPolicy<D>
  readonly permits: WeakMap<D["permit"], DocumentAttempt<D>>
  readonly executing: WeakMap<D["permit"], DocumentAttempt<D>>
  permit(): D["permit"]
  selection(records: JsonObject, ledger: ConsentJobs): View | undefined
  difference(view: Pick<DocumentView<D["identity"]>, "identity" | "progress" | "current">, records: JsonObject, snapshot: InterimPersistenceSnapshot): boolean
  job(ledger: ConsentJobs, identity: D["identity"]): DocumentJob<D["identity"]> | undefined
  /** Widens a job of this kind to the ledger's job union. */
  entry(job: DocumentJob<D["identity"]>): ConsentJob
  witness(identity: D["identity"]): RegisteredDocumentWitness
  effect(identity: D["identity"]): D["effect"]
  completed(identity: D["identity"]): D["completed"]
}
const filterDocument: DocumentKind<FilterDocument, RetainedFilterView> = {
  name: "filter",
  authority: filterAuthority,
  permits: new WeakMap(),
  executing: new WeakMap(),
  permit: () => Object.freeze({ [exactFilter]: true }),
  selection: withdrawnFilterSelection,
  difference: withdrawnFilterDifference,
  job: retainedFilterJob,
  entry: job => job,
  witness: identity => ({
    descriptor: { kind: "retained-filter-replacement", deviceId: identity.deviceId, accepted: identity.operation.record },
    registration: { kind: "registered", occurrence: identity.occurrence }
  }),
  effect: identity => parsedFilterKey(identity.operation.record).effect,
  completed: completedFilterRecord
}
const playlistDocument: DocumentKind<PlaylistDocument, RetainedPlaylistView> = {
  name: "playlist",
  authority: playlistAuthority,
  permits: new WeakMap(),
  executing: new WeakMap(),
  permit: () => Object.freeze({ [exactPlaylist]: true }),
  selection: withdrawnPlaylistSelection,
  difference: withdrawnPlaylistDifference,
  job: retainedPlaylistJob,
  entry: job => job,
  witness: identity => ({
    descriptor: { kind: "retained-playlist-restore", deviceId: identity.deviceId, accepted: identity.operation.record },
    registration: { kind: "registered", occurrence: identity.occurrence }
  }),
  effect: identity => parsedPlaylistKey(identity.operation.record).effect,
  completed: completedPlaylistRecord
}

const terminalStages = ["retire", "record", "done"] as const
type Attempted = { readonly stage: DocumentRecoveryStage; readonly write: AgreementWrite }
class DocumentAttempt<D extends DocumentTypes> {
  readonly mutations: DocumentRecoveryMutation[] = []
  readonly identity: D["identity"]
  readonly current: Agreement
  readonly generation: number
  readonly control: JsonObject
  readonly device: JsonObject
  readonly authorityRevision: number
  live = true
  last: Attempted | undefined
  remote: JsonObject | undefined
  constructor(
    readonly kind: DocumentKind<D>,
    readonly deps: ObservedDependencies<D>,
    readonly selected: DocumentView<D["identity"]>,
    public observation: Observation,
    readonly authority: ClaimAuthority,
    readonly tracker: D["tracker"],
    readonly permit: D["permit"]
  ) {
    const read = readConsentDevice(observation.records)
    if (read.kind !== "supported" || read.control?.state.kind !== "agreed") throw new TypeError(`Invalid current ${kind.name} authority`)
    this.generation = read.control.generation
    this.identity = selected.identity
    this.current = selected.current
    this.control = json(observation.records["consent:state"])
    this.device = json(observation.records.device)
    this.authorityRevision = tracker.revision
  }
  revision(): Revision {
    return { owner: this.deps.revision(), authority: this.tracker.revision, snapshot: this.deps.observationEpoch() }
  }
  stopped() {
    stop(this.deps)
    if (!this.live) throw new ObservationError({ kind: "stopped" })
  }
  progress(records = this.observation.records) {
    return this.kind.job(ledgerFor(records, this.identity.deviceId), this.identity)?.progress.kind ?? this.selected.progress
  }
  valid(observation: Observation) {
    const read = readConsentDevice(observation.records)
    return (
      read.kind === "supported" &&
      read.control?.state.kind === "agreed" &&
      read.control.generation === this.generation &&
      same(observation.records["consent:state"], this.control) &&
      same(read.raw, this.device) &&
      !this.kind.difference({ identity: this.identity, progress: this.progress(observation.records), current: this.current }, observation.records, observation.snapshot)
    )
  }
  async fresh() {
    this.stopped()
    if (this.observation.revision !== this.deps.revision() || this.observation.epoch !== this.deps.observationEpoch()) throw new ObservationError({ kind: "different" })
    const authority = await this.kind.authority.authorize(this.deps, this.identity, this.tracker)
    this.stopped()
    const next = await observe(this.deps)
    this.stopped()
    if (!same(authority, this.authority) || this.authorityRevision !== this.tracker.revision) throw new ObservationError({ kind: "authority" })
    if (!same(next.records, this.observation.records) || next.revision !== this.observation.revision || next.epoch !== this.observation.epoch || !this.valid(next))
      throw new ObservationError({ kind: "different" })
    return next
  }
  interrupt(error: unknown): RetainedDocumentExecution<D["identity"]> {
    if (this.last) {
      this.live = false
      this.deps.uncertainty()
      return { kind: "unconfirmed", identity: this.identity, ...this.last, observation: failure(error), mutations: [...this.mutations] }
    }
    if (error instanceof ObservationError) return { kind: "unavailable", identity: this.identity, reason: error.observation.kind === "stopped" ? "disposed" : "stale", mutations: [] }
    return { kind: "preflight-failed", identity: this.identity, error, mutations: [] }
  }
  async mutate(stage: DocumentRecoveryStage, batch: JsonObject, setter: () => Promise<void>): Promise<RetainedDocumentExecution<D["identity"]> | undefined> {
    const everyWrite = this.kind.authority.syncAdmission === "every-write"
    try {
      await (everyWrite ? this.admission() : this.fresh())
    } catch (error) {
      return this.interrupt(error)
    }
    const before = this.observation,
      revision = this.revision()
    try {
      this.stopped()
    } catch (error) {
      return this.interrupt(error)
    }
    let write: AgreementWrite = { kind: "resolved" }
    this.last = { stage, write }
    this.deps.allowSnapshots({ ...before.records, ...batch }, this.identity.operation.record)
    try {
      await setter()
    } catch (error) {
      write = { kind: "rejected", error }
    }
    this.last = { stage, write }
    try {
      this.stopped()
      const after = await observe(this.deps)
      this.stopped()
      const auth = await this.kind.authority.authorize(this.deps, this.identity, this.tracker)
      this.stopped()
      const final = await observe(this.deps)
      this.stopped()
      confirmDocumentObservation(before, after, final, auth, this.authority, this.tracker.revision, this.authorityRevision)
      if (!same(final.records, { ...before.records, ...batch }) || !this.valid(final)) {
        if (write.kind === "rejected" && same(final.records, before.records) && this.valid(final)) {
          this.live = false
          return { kind: "failed", identity: this.identity, stage, write, mutations: [...this.mutations] }
        }
        throw new ObservationError({ kind: "different" })
      }
      this.observation = final
      if (everyWrite) await this.admission()
      this.mutations.push({ stage, write, observed: { before: revision, after: this.revision() } })
    } catch (error) {
      return this.interrupt(error)
    } finally {
      this.deps.allowSnapshots()
    }
  }
  async admission() {
    await this.fresh()
    this.stopped()
    const effect = this.kind.effect(this.identity)
    if (effect.admission.kind === "off") return
    const remote = await this.deps.readSync(this.permit)
    this.stopped()
    if (!consentObject(remote)) throw new ObservationError({ kind: "different" })
    if (this.remote && !same(this.remote, remote)) throw new ObservationError({ kind: "different" })
    this.remote = freezeConsentValue(json(remote))
    validateSyncedDocument(this.observation.records, remote, effect)
    await this.fresh()
    this.stopped()
  }
  confirmed(): ConfirmedExecution<D["identity"]> {
    return { kind: "confirmed", identity: this.identity, original: this.identity.original, current: this.current, activation: "held", mutations: [...this.mutations] }
  }
}

async function readExactSync<D extends DocumentTypes>(kind: DocumentKind<D>, permit: D["permit"], read: () => Promise<unknown>): Promise<unknown> {
  const attempt = kind.executing.get(permit)
  if (!attempt || !attempt.live) throw new Error(`No live exact ${kind.name} authority`)
  attempt.stopped()
  const result = await read()
  attempt.stopped()
  return result
}
async function terminal<D extends DocumentTypes>(attempt: DocumentAttempt<D>, ports: TerminalPorts<D["completed"]>): Promise<RetainedDocumentExecution<D["identity"]>> {
  for (const stage of terminalStages) {
    await attempt.admission()
    const ledger = ledgerFor(attempt.observation.records, attempt.identity.deviceId),
      job = attempt.kind.job(ledger, attempt.identity),
      completed = attempt.kind.completed(attempt.identity)
    if (!job || job.progress.kind !== "terminal" || job.permission.kind === "held" || job.permission.kind === "prepared") throw new ObservationError({ kind: "different" })
    if (stage === "retire" && job.permission.kind === "retiring") continue
    if (stage === "record" && same(attempt.observation.records[interimConversionKey], completed)) continue
    if (stage !== "retire" && job.permission.kind !== "retiring") throw new ObservationError({ kind: "different" })
    if (stage === "done" && !same(attempt.observation.records[interimConversionKey], completed)) throw new ObservationError({ kind: "different" })
    const next = replaceJob(
      ledger,
      attempt.kind.entry({
        identity: attempt.identity,
        progress: { kind: "terminal" },
        permission: stage === "done" ? { kind: "done" } : { kind: "retiring", generation: attempt.generation, current: attempt.current }
      })
    )
    const batch: JsonObject = stage === "record" ? { [interimConversionKey]: completed } : json({ [consentJobsKey]: next })
    const failed = await attempt.mutate(stage, batch, () => (stage === "record" ? ports.setCompleted(completed) : ports.setLedger(next)))
    if (failed) return failed
  }
  if (attempt.identity.operation.record.pending.effect.admission.kind === "synced") await attempt.admission()
  return attempt.confirmed()
}
async function executeExact<D extends DocumentTypes>(
  kind: DocumentKind<D>,
  permit: D["permit"],
  ports: TerminalPorts<D["completed"]>,
  setDocuments: (effect: D["effect"]) => Promise<void>
): Promise<RetainedDocumentExecution<D["identity"]>> {
  const attempt = kind.permits.get(permit)
  kind.permits.delete(permit)
  if (!attempt || !attempt.live) throw new TypeError(`Invalid or consumed exact ${kind.name} permit`)
  kind.executing.set(permit, attempt)
  try {
    if (attempt.progress() === "terminal") return await terminal(attempt, { setLedger: ports.setLedger, setCompleted: ports.setCompleted })
    await attempt.admission()
    const effect = kind.effect(attempt.identity)
    if (!same(attempt.observation.records[documentKey(effect.key)], effect.after) || !same(recoveryHistory(attempt.observation.records), effect.history.after)) {
      const batch: JsonObject = { [documentKey(effect.key)]: effect.after }
      if (effect.history.after.kind === "present") batch.sync = effect.history.after.raw
      const failed = await attempt.mutate("documents", batch, () => setDocuments(effect))
      if (failed) return failed
    }
    await attempt.admission()
    const ledger = ledgerFor(attempt.observation.records, attempt.identity.deviceId)
    const next = replaceJob(
      ledger,
      kind.entry({ identity: attempt.identity, progress: { kind: "terminal" }, permission: { kind: "retiring", generation: attempt.generation, current: attempt.current } })
    )
    const failed = await attempt.mutate("retire", json({ [consentJobsKey]: next }), () => ports.setLedger(next))
    if (failed) return failed
    return await terminal(attempt, { setLedger: ports.setLedger, setCompleted: ports.setCompleted })
  } catch (error) {
    return attempt.interrupt(error)
  } finally {
    kind.permits.delete(permit)
    kind.executing.delete(permit)
  }
}

function createWithdrawnDocumentRecovery<D extends DocumentTypes, View extends DocumentView<D["identity"]>>(kind: DocumentKind<D, View>, deps: Dependencies<D>) {
  const policy = kind.authority
  const tracker = policy.tracker()
  const reviews = new WeakMap<View, { readonly epoch: number; readonly authority: number }>()
  const authorityMoved = (captured: { readonly authority: number }) => policy.review !== undefined && captured.authority !== tracker.revision
  const snapshots = new Map<string, unknown>()
  let epoch = 0,
    expectedSnapshots: { readonly explicit: unknown; readonly startup: unknown } | undefined
  function observedSnapshot(channel: "explicit" | "startup", value: unknown) {
    if (snapshots.has(channel) && !same(snapshots.get(channel), value) && !(expectedSnapshots && same(expectedSnapshots[channel], value))) epoch++
    snapshots.set(channel, isJsonValue(value) ? detachAgreement(value) : null)
    return value
  }
  let closed = false
  const uncertainty = () => {
    closed = true
    deps.uncertainty()
  }
  const host = deps.host
  const ownedDeps: ObservedDependencies<D> = {
    ...deps,
    uncertainty,
    host:
      host.kind !== "fixture"
        ? host
        : {
            ...host,
            snapshot: {
              async read() {
                const value = await host.snapshot.read()
                observedSnapshot("explicit", value)
                return value
              }
            }
          },
    async observeRetainedAgreement() {
      const value = await deps.observeRetainedAgreement?.()
      observedSnapshot("startup", value)
      return value
    },
    observationEpoch: () => epoch,
    allowSnapshots(records, accepted) {
      if (!records || !accepted) {
        expectedSnapshots = undefined
        return
      }
      const retained = localSnapshot(records, accepted)
      expectedSnapshots = { explicit: { retained, history: recoveryHistory(records) }, startup: retained }
    }
  }
  return {
    async review(view: View, records: JsonObject): Promise<boolean> {
      if (closed) return false
      try {
        const current = await observe(ownedDeps)
        if (!same(records, current.records) || kind.difference(view, current.records, current.snapshot)) return false
        if (policy.review) await policy.review(ownedDeps, tracker)
        reviews.set(view, { epoch, authority: tracker.revision })
        return true
      } catch {
        return false
      }
    },
    async recover(
      origin: UiOrigin,
      capture: Capture,
      selected: View
    ): Promise<{
      readonly execution: RetainedDocumentExecution<D["identity"]>
      readonly completionCheck: ObservationFailure | { readonly kind: "complete" } | { readonly kind: "not-complete" }
      readonly records?: JsonObject
    }> {
      let attempt: DocumentAttempt<D> | undefined
      const permit = kind.permit(),
        everyWrite = policy.syncAdmission === "every-write"
      const unavailable = (): RetainedDocumentExecution<D["identity"]> => ({ kind: "unavailable", identity: selected.identity, reason: deps.stopped() ? "disposed" : "stale", mutations: [] })
      const incomplete = (execution: RetainedDocumentExecution<D["identity"]>) => ({ execution, completionCheck: { kind: "not-complete" as const } })
      try {
        const captured = reviews.get(selected)
        if (
          closed ||
          !captured ||
          authorityMoved(captured) ||
          captured.epoch !== epoch ||
          !agreementOrigin(origin) ||
          origin.incognito ||
          !same(origin, capture.origin) ||
          capture.revision !== deps.revision()
        )
          return incomplete(unavailable())
        const observation = await observe(ownedDeps)
        if (captured.epoch !== epoch || capture.revision !== deps.revision() || !same(observation.records, capture.records)) return incomplete(unavailable())
        let ledger = ledgerFor(observation.records, selected.identity.deviceId)
        const again = kind.selection(observation.records, ledger)
        if (
          !again ||
          !same(again.identity, selected.identity) ||
          again.progress !== selected.progress ||
          again.registration !== selected.registration ||
          kind.difference(selected, observation.records, observation.snapshot)
        )
          return incomplete(unavailable())
        const auth = await policy.authorize(ownedDeps, selected.identity, tracker)
        if (authorityMoved(captured)) return incomplete(unavailable())
        attempt = new DocumentAttempt(kind, ownedDeps, selected, observation, auth, tracker, permit)
        if (everyWrite) kind.executing.set(permit, attempt)
        await attempt.fresh()
        if (selected.registration === "unregistered") {
          const identity = selected.identity
          if (ledger.next >= Number.MAX_SAFE_INTEGER || identity.occurrence !== ledger.next) return incomplete(unavailable())
          const entry = kind.entry({ identity, progress: { kind: "accepted" }, permission: { kind: "held" } })
          const next: ConsentJobs = { ...ledger, next: ledger.next + 1, jobs: [...ledger.jobs, entry], retainedDocuments: [...(ledger.retainedDocuments ?? []), kind.witness(identity)] }
          const failed = await attempt.mutate("register", json({ [consentJobsKey]: next }), () => deps.set(json({ [consentJobsKey]: next })))
          if (failed) return incomplete(failed)
          ledger = next
        }
        for (const grant of ["prepared", "armed"] as const) {
          const permission = { kind: grant, generation: attempt.generation, current: attempt.current }
          const next = replaceJob(
            ledger,
            kind.entry(
              selected.progress === "terminal"
                ? { identity: selected.identity, progress: { kind: "terminal" }, permission }
                : { identity: selected.identity, progress: { kind: "accepted" }, permission }
            )
          )
          const failed = await attempt.mutate(grant === "prepared" ? "prepare" : "authorize", json({ [consentJobsKey]: next }), () => deps.set(json({ [consentJobsKey]: next })))
          if (failed) return incomplete(failed)
          ledger = next
        }
        kind.permits.set(permit, attempt)
        let execution: RetainedDocumentExecution<D["identity"]>
        try {
          execution = await deps.execute(permit)
        } catch (error) {
          execution = attempt.interrupt(error)
        } finally {
          kind.permits.delete(permit)
          kind.executing.delete(permit)
        }
        if (execution.kind !== "confirmed") return incomplete(execution)
        try {
          if (everyWrite) {
            kind.executing.set(permit, attempt)
            await attempt.admission()
          } else await attempt.fresh()
          const final = await observe(ownedDeps)
          attempt.stopped()
          const job = kind.job(ledgerFor(final.records, attempt.identity.deviceId), attempt.identity)
          const exactMutations =
            execution.mutations.length === attempt.mutations.length &&
            execution.mutations.every((mutation, index) => {
              const expected = attempt?.mutations[index]
              return (
                expected &&
                mutation.stage === expected.stage &&
                same(mutation.observed, expected.observed) &&
                mutation.write.kind === expected.write.kind &&
                (mutation.write.kind !== "rejected" || (expected.write.kind === "rejected" && mutation.write.error === expected.write.error))
              )
            })
          if (
            !same(execution.identity, attempt.identity) ||
            !same(execution.original, attempt.identity.original) ||
            !same(execution.current, attempt.current) ||
            execution.activation !== "held" ||
            !exactMutations ||
            !same(final.records, attempt.observation.records) ||
            final.revision !== attempt.observation.revision ||
            !attempt.valid(final) ||
            job?.permission.kind !== "done" ||
            job.progress.kind !== "terminal" ||
            !same(final.records[interimConversionKey], kind.completed(attempt.identity))
          ) {
            uncertainty()
            return { execution, completionCheck: { kind: "different" } }
          }
          return { execution, completionCheck: { kind: "complete" }, records: final.records }
        } catch (error) {
          uncertainty()
          return { execution, completionCheck: failure(error) }
        }
      } catch (error) {
        return incomplete(attempt ? attempt.interrupt(error) : error instanceof ObservationError ? unavailable() : { kind: "preflight-failed", identity: selected.identity, error, mutations: [] })
      } finally {
        kind.permits.delete(permit)
        kind.executing.delete(permit)
        if (attempt) attempt.live = false
      }
    }
  }
}

export function readExactFilterSync(permit: ExactRetainedFilterPermit, read: () => Promise<unknown>): Promise<unknown> {
  return readExactSync(filterDocument, permit, read)
}
export function executeExactRetainedFilter(permit: ExactRetainedFilterPermit, ports: FilterRecoveryPorts): Promise<RetainedFilterExecution> {
  return executeExact(filterDocument, permit, ports, effect => ports.setFilter(effect))
}
export function createWithdrawnFilterRecovery(deps: Dependencies<FilterDocument>) {
  return createWithdrawnDocumentRecovery(filterDocument, deps)
}

export function readExactPlaylistSync(permit: ExactRetainedPlaylistPermit, read: () => Promise<unknown>): Promise<unknown> {
  return readExactSync(playlistDocument, permit, read)
}
export function executeExactRetainedPlaylist(permit: ExactRetainedPlaylistPermit, ports: PlaylistRecoveryPorts): Promise<RetainedPlaylistExecution> {
  return executeExact(playlistDocument, permit, ports, effect => ports.setPlaylist(effect))
}
export function createWithdrawnPlaylistRecovery(deps: Dependencies<PlaylistDocument>) {
  return createWithdrawnDocumentRecovery(playlistDocument, deps)
}
