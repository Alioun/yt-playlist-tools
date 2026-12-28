import type { FeatureId, JobData, JobInvocation, JobOf, JobResult, Origin, RemovalIdentity, Site } from "../../shared/contracts"
import type { AccountKey, Filter, PlaylistId, ShortcutId, VideoId } from "../../shared/model"
import { decide } from "../../shared/rules/channel-filter"
import { failureOf, toastPlan, type ExplicitFailure, type ExplicitOutcome, type Failure, type Outcome, type ToastPlan } from "../../shared/rules/outcomes"
import {
  live,
  RECENT_MS,
  type GatherClosedTab,
  type GatherClosing,
  type GatherRecentAdd,
  type GatherReopen,
  type GatherReview,
  type SessionEdit,
  type SessionPort,
  type SessionRevision,
  type Skip
} from "../store/session-memory"
import { isTabPing, type TabPing } from "../../shared/contracts/tabs"
import { createRequests, hold, holds, lacks, type Entry, type Read } from "./requests"
import { createSessionFacts, type MemoryFailure, type MemoryReport, type PrivateSkipChange, type Scope } from "./session-facts"
import type { TabAddRequest, TabRemoveRequest, UndoHandle } from "../../shared/contracts/tab-actions"
import type { PopupAddRequest, PopupRemoveRequest } from "../../shared/contracts/ui-add"

// Facts the gateway recognised that JobResult can't carry. Each is a YT-ADD-28 row or YT-ADD-05's duplicate rejection.
type WriteFact = "not-sent" | "duplicate" | "missing" | "full" | "refused" | "account-refused"
type RemoveFact = "not-sent" | "account-refused"
export type Facts = {
  membership: "not-sent" | "unreadable" | "account-refused"
  add: WriteFact
  save: WriteFact
  remove: RemoveFact
  unsave: RemoveFact
  addBatch: "not-sent" | "missing" | "full" | "account-refused"
  removeBatch: RemoveFact
}
export type FlowJob = keyof Facts
export type BatchObservation = JobData<JobOf<"addBatch">>["results"][number] | { videoId: VideoId; fact: "duplicate" | "refused"; setVideoId?: never; failure?: never }
export type Answer<K extends FlowJob> =
  | { kind: "result"; result: JobResult<JobOf<K>> }
  | { kind: "fact"; fact: Facts[K] }
  | (K extends "addBatch" ? { kind: "observed"; results: readonly BatchObservation[] } : never)
export type Execution = {
  lane: string
  acct: AccountKey | null
  run: { [K in FlowJob]: (call: JobInvocation<JobOf<K>>) => Promise<Answer<K>> }
  // The tab that answered this execution's latest job, when the adapter knows it. A gather closes it last.
  served?: () => number | null
}

/** What opened an explicit add: a page's feature, or the popup's Playing now, which no feature switch gates. */
export type Opener = FeatureId | PopupAddRequest["opener"]
export type Feature = { kind: "auto-add" } | { kind: "shortcut"; shortcut: ShortcutId } | { kind: "quick-save"; site: Site; opener: Opener } | { kind: "picker"; opener: Opener }
export type Target = { playlist: PlaylistId; filter?: Filter }
export type Shared = { on: boolean; feedback: boolean }
export type AccountSettings = { targets: readonly Target[]; created: Readonly<Partial<Record<PlaylistId, number>>> }
export type Mark = { acct: AccountKey; playlist: PlaylistId; mark: "missing" | "full" | "clear" }
export type Owner = {
  writable(): boolean
  mark(change: Mark, origin: Origin): void
}
// What one action read from the owner before it started. Each add, untick and gather gets its own, so no other tab's action changes it.
export type View = {
  shared(feature: Feature): Shared
  // Null for an account other than the one the view was read for.
  account(feature: Feature, acct: AccountKey): AccountSettings | null
  // Skips a mark the view already shows.
  mark(change: Mark, origin: Origin): void
  // `device.recentAdds` (DATA-52). Off, no add is listed in Recent adds.
  recentAdds: boolean
  // This action's own copy of the account's known playlist titles. The action's membership read brings it up to date. Recent adds lists an unknown title as empty.
  titles(acct: AccountKey): Partial<Record<PlaylistId, string>>
}
// `now` is wall time, because persisted deadlines must compare across workers. `generation` names this engine so no handle outlives it by accident.
export type Ports = {
  execution(origin: Origin, site: Site, gatherAccount?: AccountKey): Promise<Execution | null>
  musicChecks?(origin: Extract<Origin, { kind: "tab" }>, acct: AccountKey, video: VideoId, playlist: PlaylistId): Promise<Read>
  owner: Owner
  session: SessionPort
  now(): number
  wait(ms: number): Promise<void>
  generation(): string
  /** The console log of each add (YT-ADD-26), which also takes each filter decision (YT-CF-18). */
  log?(line: string): void
}

export type AddRequest = TabAddRequest | PopupAddRequest
export type RemoveRequest = TabRemoveRequest | PopupRemoveRequest
export type BatchOutcomes = readonly { video: VideoId; outcome: VideoOutcome }[]
// A gather's own facts for its Undo record. They are planned once the outcomes are known, inside the batch's hold, and written in the record's one change.
// The Recent entry takes the record's own time, so both name one moment.
export type BatchRecord = {
  readonly windowId: number
  readonly closed: readonly GatherClosedTab[]
  readonly recent: Omit<GatherRecentAdd, "at"> | null
  // The tabs about to close, kept as a plan until the after-close check (`settle`) names those that are gone.
  readonly closing?: readonly GatherClosing[]
  // Videos YouTube refused this session (DATA-58 `refused`), written in the record's own change.
  readonly refused?: readonly VideoId[]
}
// Watch later keeps the name the cache gives it, whatever language YouTube answers in.
function learnTitles(view: View, acct: AccountKey, membership: Read) {
  if (membership.kind !== "rows") return
  const titles = view.titles(acct)
  for (const { id, title } of membership.rows) if (title && id !== "WL") titles[id] = title
}
export type BatchRequest = {
  playlist: PlaylistId
  videos: readonly VideoId[]
  auto: boolean
  // The account the caller chose the playlist for. Another serving account writes nothing.
  acct?: AccountKey
  sources?: { id: string; windowId: number; at: number; tabs: readonly Pick<GatherClosing, "tabId" | "video">[] }
  hasAlternate?: boolean
  current?: () => Promise<boolean>
  progress?: (done: number, total: number) => void
  record?: (outcomes: BatchOutcomes) => Promise<BatchRecord>
}

export type { UndoHandle }
// The later tab router resolves `acct` from its authenticated registry, never from a page message.
export type SkipRequest = { acct: AccountKey; video: VideoId } & ({ kind: "skip"; playlists: Skip } | { kind: "unskip" })
export type { MemoryFailure, MemoryReport, PrivateSkipChange }
export type PrivateSkipRequest = {
  readonly context: {
    readonly tab: { readonly tabId: number; readonly incognito: true; readonly site: Site }
    readonly info: Extract<TabPing, { signedIn: true }>
  }
  readonly revision: SessionRevision
}
export type PrivateSkipRead =
  | { readonly kind: "skips"; readonly entries: readonly (readonly [VideoId, Skip])[] }
  | { readonly kind: "unavailable"; readonly reason: "context" | "held" | "revision" | "session" | "disposed" }
type MemoryStatus = { readonly memory?: readonly MemoryFailure[] }
type Ended = { kind: "no-tab" }
export type AddReport = MemoryStatus &
  (
    | { kind: "report"; outcomes: Readonly<Record<PlaylistId, Outcome>>; toast: ToastPlan | null; feedback: boolean; undo: UndoHandle | null }
    | { kind: "stopped"; outcomes: Readonly<Record<PlaylistId, Outcome>>; pending: readonly PlaylistId[]; feedback: boolean; toast: null; undo: null }
    | { kind: "choose" }
    | { kind: "signed-out" }
    | Ended
  )
export type RemoveReport = MemoryStatus &
  (
    | { kind: "removed"; playlist: PlaylistId; video: VideoId; feedback: boolean; toast: ToastPlan | null; undo: UndoHandle | null }
    | { kind: "failed"; failure: ExplicitFailure }
    | { kind: "stopped"; removed: boolean; playlist: PlaylistId; video: VideoId; undo: null }
    | { kind: "signed-out" }
    | Ended
  )
type ReviewMembership = NonNullable<GatherReview["attempt"]>["membership"]
export type VideoOutcome = Extract<Outcome, { kind: "added" | "already-in" }> | (Extract<Outcome, { kind: "failed" }> & { membership?: ReviewMembership })
export type BatchReport = MemoryStatus &
  (
    | { kind: "report"; outcomes: BatchOutcomes; undo: UndoHandle | null; served?: number | null; canSwitch?: true }
    | { kind: "stopped"; outcomes: BatchOutcomes; pending: readonly VideoId[]; undo: null }
    | { kind: "signed-out" }
    | Ended
  )
// `reopen` is present only for a gather whose record names the tabs it closed, once every entry is confirmed removed.
// `closed` is the after-close evidence. `closing` is a saved plan whose evidence was never saved; Gather reconciles it with the tabs that still exist.
export type UndoReport = MemoryStatus &
  (
    | { kind: "undone"; reopen?: { readonly windowId: number; readonly closed: readonly GatherClosedTab[]; readonly closing?: readonly GatherClosing[] } }
    | { kind: "failed"; completed: number; of: number; failure: ExplicitFailure; toast: ToastPlan | null }
    | { kind: "stopped"; completed: number; of: number }
    | { kind: "signed-out" }
    | { kind: "expired" }
    | Ended
  )

export type AddFlow = {
  add(request: AddRequest, origin: Origin, view: View): Promise<AddReport>
  remove(request: RemoveRequest, origin: Origin, view: View): Promise<RemoveReport>
  undo(handle: UndoHandle, origin: Origin): Promise<UndoReport>
  batch(request: BatchRequest, origin: Origin, view: View): Promise<BatchReport>
  // Records which of a gather's planned tabs the after-close check read back as gone, in the record's own scope.
  settle(handle: UndoHandle, closed: readonly GatherClosedTab[], origin: Origin): Promise<MemoryReport>
  pause(paused: boolean): Promise<MemoryReport>
  skip(request: SkipRequest, origin: Origin): Promise<MemoryReport>
  subscribePrivateSkips(changed: (event: PrivateSkipChange) => void, revoked?: () => void): () => void
  readPrivateSkips(request: PrivateSkipRequest): Promise<PrivateSkipRead>
  release(handle: UndoHandle): void
  releaseTab(lane: string): void
  quiesce(): Promise<void>
}

export { RECENT_MS, PAUSE_MS, GATHERS } from "../store/session-memory"
export const CREATED_MS = 30_000
export const CHUNK = 50

type Undo = { recheck?: true; kind: UndoHandle["kind"]; acct: AccountKey; site: Site; auto: boolean; entries: Entry[] }
type Ordinary = Undo & { kind: "add" | "remove"; listed: boolean; scope: Scope; lane: string }
type Reopen = NonNullable<Extract<UndoReport, { kind: "undone" }>["reopen"]>
// Where an Undo's record lives. An add's or an untick's lives in this engine. A gather's lives in session memory, so a later engine can undo it.
type UndoSource = {
  readonly record: Undo
  // The record again under the tuple hold, or undefined once it ended meanwhile. A gather's names the tabs it reopens once every entry is removed.
  reread(): (Undo & { reopen?: Reopen }) | undefined
  // Whether the record still grants its writes.
  authorized(): boolean
  // Whether Recent adds can hold an entry that names this Undo, so the Undo drops it.
  readonly listed: boolean
  // After the removals, failed or not. A gather's record keeps the entries Undo could not remove.
  leave?(work: Undo, revision: SessionRevision | undefined): Promise<boolean>
}
type Written = { outcomes: Record<PlaylistId, ExplicitOutcome>; held: PlaylistId[]; entries: Entry[] }

class Stopped extends Error {}

export function createAddFlow(ports: Ports): AddFlow {
  const instance = ports.generation()
  const tuples = new Map<string, Promise<void>>()
  const shownTabs = new Map<string, Set<string>>()
  const undos = new Map<string, Ordinary>()
  const running = new Set<Promise<unknown>>()
  let serial = 0
  let halted = false
  let draining: Promise<void> | null = null
  let halt = () => {}
  const stopping = new Promise<void>(resolve => {
    halt = resolve
  })

  const tuple = (acct: AccountKey, playlist: PlaylistId, video: VideoId) => `${acct} ${playlist} ${video}`
  const scopeOf = (origin: Origin): Scope => ("incognito" in origin && origin.incognito ? "private" : "normal")
  const facts = createSessionFacts({
    session: ports.session,
    now: () => ports.now(),
    life: { halted: () => halted, active, stop, join },
    reconciled(current) {
      for (const [id, undo] of undos) if (!current(undo.acct)) undos.delete(id)
    }
  })
  const { memory, load, remember, note } = facts
  const requests = createRequests({ facts, now: () => ports.now(), active, writable: () => !halted && ports.owner.writable() })
  const { pin, send, mark, observe, blocked, read, addOne, removeOne, revision: revisionOf } = requests

  // Holds work until it settles, so quiesce drains it.
  function join(work: Promise<unknown>): void {
    running.add(work)
    const forget = () => {
      running.delete(work)
    }
    void work.then(forget, forget)
  }

  // Auto-add skips a video the user took back. A private skip must be in memory before queued auto-adds read it.
  async function skipAutoAdd(scope: Scope, acct: AccountKey, playlist: PlaylistId, video: VideoId, revision: SessionRevision | undefined): Promise<void> {
    const edits = [{ kind: "skip", acct, video, playlists: [playlist] }] as const
    if (scope === "private") await remember(scope, edits, revision)
    else note(scope, edits, revision)
  }

  function isRecent(scope: Scope, acct: AccountKey, playlist: PlaylistId, video: VideoId): boolean {
    const now = ports.now()
    return memory(scope).recent.some(row => row.acct === acct && row.playlist === playlist && row.video === video && live(row.at, RECENT_MS, now))
  }

  function skipped(scope: Scope, acct: AccountKey, playlist: PlaylistId, video: VideoId): boolean {
    const skip = memory(scope).skips.get(acct)?.get(video)
    return skip === "all" || skip?.includes(playlist) === true
  }

  // Worker teardown revokes this engine's authority only. Normal gather history stays in the session for the next engine.
  function revoke(): void {
    halted = true
    halt()
    undos.clear()
    facts.clear()
  }

  function stop(): never {
    revoke()
    throw new Stopped()
  }

  function active(): void {
    if (!halted && ports.owner.writable()) return
    stop()
  }

  function track<T extends object>(work: () => Promise<T>, stopped: () => T, context?: () => { scope: Scope; acct: AccountKey | null }): Promise<T> {
    const action = (async () => {
      active()
      const result = await work()
      if (!context) return result
      const { scope, acct } = context()
      const issues = await facts.failures(scope, acct)
      return issues.length ? { ...result, memory: issues } : result
    })().catch((error: unknown) => {
      if (error instanceof Stopped) return stopped()
      throw error
    })
    join(action)
    return action
  }

  async function ripen(createdAt: number | undefined): Promise<void> {
    const wait = createdAt === undefined ? 0 : createdAt + CREATED_MS - ports.now()
    if (wait > 0) await Promise.race([ports.wait(wait), stopping])
  }

  async function write(
    exec: Execution,
    request: AddRequest,
    acct: AccountKey,
    scope: Scope,
    targets: readonly PlaylistId[],
    created: AccountSettings["created"],
    origin: Origin,
    written: Written,
    view: View
  ): Promise<Written> {
    const early = blocked(exec, acct, scope)
    if (early) {
      for (const playlist of targets) written.outcomes[playlist] = { kind: "failed", failure: early }
      return written
    }
    const pendingTargets = targets.filter(playlist => {
      if (!isRecent(scope, acct, playlist, request.video)) return true
      written.outcomes[playlist] = { kind: "already-in" }
      return false
    })
    if (!pendingTargets.length) return written
    const picker = "playlist" in request
    if (picker) await ripen(created[request.playlist])
    const { musicChecks } = ports
    const fallback =
      picker && request.site === "music" && origin.kind === "tab" && musicChecks ? { playlist: request.playlist, check: () => musicChecks(origin, acct, request.video, request.playlist) } : undefined
    const membership = await read(exec, acct, scope, request.video, fallback)
    learnTitles(view, acct, membership)
    if (membership.kind === "failed") {
      for (const playlist of pendingTargets) written.outcomes[playlist] = { kind: "failed", failure: membership.failure }
      return written
    }
    if (membership.kind === "unreadable" && request.via === "auto-add") {
      written.held = pendingTargets
      return written
    }
    for (const playlist of pendingTargets) {
      if (holds(membership, playlist)) {
        written.outcomes[playlist] = { kind: "already-in" }
        continue
      }
      if (picker && !lacks(membership, playlist)) {
        written.outcomes[playlist] = { kind: "failed", failure: "not-sent" }
        continue
      }
      if (!picker) await ripen(created[playlist])
      const stop = blocked(exec, acct, scope)
      if (stop) {
        written.outcomes[playlist] = { kind: "failed", failure: stop }
        continue
      }
      const [outcome, entry] = await addOne(exec, request.site, acct, scope, playlist, request.video, origin, view)
      written.outcomes[playlist] = outcome
      if (entry) written.entries.push(entry)
    }
    return written
  }

  function keep(undo: Omit<Ordinary, "scope" | "lane">, scope: Scope, lane: string, revision: SessionRevision | undefined): UndoHandle | null {
    if (!undo.entries.length || !facts.current(revision, undo.acct)) return null
    const id = `${instance}:${++serial}`
    undos.set(id, { ...undo, scope, lane })
    return { kind: undo.kind, id }
  }

  // Gather Undo exists only once its record is remembered in its own scope, so a handle never outlives an unsaved record.
  async function keepGather(
    scope: Scope,
    acct: AccountKey,
    playlist: PlaylistId,
    entries: readonly Entry[],
    revision: SessionRevision | undefined,
    auto: boolean,
    plan: BatchRecord | null,
    recentAdds: boolean,
    review: SessionEdit[]
  ): Promise<UndoHandle | null> {
    const [first, ...rest] = entries.map(entry => ({ video: entry.video, setVideoId: entry.identity.setVideoId ?? null }))
    const refused = plan?.refused?.length ? { refused: plan.refused } : {}
    if (!first) {
      // Nothing was added, so there is nothing to remove. The tabs it is about to close still need a record that can reopen them.
      const [closing, ...more] = plan?.closing ?? []
      if (!plan || !closing) {
        if (plan && (auto || plan.refused?.length || review.length))
          await remember(scope, [{ kind: "gather-attempt", acct, windowId: plan.windowId, refused: plan.refused ?? [] }, ...review], revision)
        return null
      }
      const id = `${instance}:${++serial}`
      const record: Omit<GatherReopen, "seq"> = { id, at: ports.now(), auto, acct, playlist, windowId: plan.windowId, closing: [closing, ...more] }
      const kept = await remember(scope, [{ kind: "gather-reopen", record, ...refused }, ...review], revision)
      return kept.kind === "remembered" ? { kind: "gather", id } : null
    }
    const id = `${instance}:${++serial}`
    // With a plan, the record keeps the planned tabs apart from `closed`, which only the after-close check fills.
    const closedFacts = !plan
      ? {}
      : !plan.closing
        ? { windowId: plan.windowId, closed: plan.closed }
        : plan.closing.length
          ? { windowId: plan.windowId, closing: plan.closing }
          : { windowId: plan.windowId }
    const record = { id, at: ports.now(), auto, acct, playlist, added: [first, ...rest] as const, ...closedFacts }
    // A private gather is never listed in Recent adds.
    const recent = scope === "normal" && plan?.recent && recentAdds ? { recent: { ...plan.recent, at: record.at } } : {}
    const kept = await remember(scope, [{ kind: "gather", record, ...recent, ...refused }, ...review], revision)
    return kept.kind === "remembered" ? { kind: "gather", id } : null
  }

  function reopenRecord(scope: Scope, id: string): GatherReopen | undefined {
    return memory(scope).gather.last.flatMap(record => (record.kind === "reopen" && record.record.id === id ? [record.record] : []))[0]
  }

  // Consume the reopen record before handing the tabs back to Gather.
  async function undoReopen(scope: Scope, record: GatherReopen): Promise<UndoReport> {
    const left = await remember(scope, [{ kind: "gather-left", id: record.id, acct: record.acct, added: [] }], facts.revision())
    active()
    if (left.kind !== "remembered") return { kind: "failed", completed: 0, of: 0, failure: "not-sent", toast: toastPlan({ kind: "undo-failed" }, true) }
    return { kind: "undone", reopen: { windowId: record.windowId, closed: record.closed ?? [], ...(record.closing?.length ? { closing: record.closing } : {}) } }
  }

  function settle(handle: UndoHandle, closed: readonly GatherClosedTab[], origin: Origin) {
    const scope = scopeOf(origin)
    return track<MemoryReport>(
      async () => {
        const unloaded = await load()
        if (unloaded) return unloaded
        if (handle.kind !== "gather") return { kind: "unavailable", reason: "stale" }
        const acct = reopenRecord(scope, handle.id)?.acct ?? memory(scope).gathers.find(gather => gather.id === handle.id)?.acct
        if (!acct) return { kind: "unavailable", reason: "stale" }
        return remember(scope, [{ kind: "gather-closed", id: handle.id, acct, closed }])
      },
      () => ({ kind: "stopped" })
    )
  }

  function gatherUndo(scope: Scope, id: string): (Undo & { reopen?: Reopen }) | undefined {
    const record = memory(scope).gathers.find(gather => gather.id === id)
    if (!record) return
    const closing = record.closing ?? []
    const reopen =
      (record.closed?.length || closing.length) && record.windowId !== undefined ? { reopen: { windowId: record.windowId, closed: record.closed ?? [], ...(closing.length ? { closing } : {}) } } : {}
    return {
      kind: "gather",
      acct: record.acct,
      site: "www",
      auto: record.auto,
      ...(record.recheck ? { recheck: true } : {}),
      entries: record.added.map(({ video, setVideoId }) => ({ playlist: record.playlist, video, identity: setVideoId !== null ? { setVideoId } : { videoId: video } })),
      ...reopen
    }
  }

  function undoSource(handle: UndoHandle, scope: Scope): UndoSource | undefined {
    if (handle.kind === "gather") {
      const record = gatherUndo(scope, handle.id)
      const authorized = () => memory(scope).gathers.some(gather => gather.id === handle.id)
      return (
        record && {
          record,
          reread: () => gatherUndo(scope, handle.id),
          authorized,
          // A gather's record does not say whether Recent adds listed it, and a later engine can undo it, so the rows say.
          listed: memory(scope).recentUndos.some(row => row.acct === record.acct && row.undo === handle.id),
          async leave(work, revision) {
            if (!authorized()) return false
            const added = work.entries.map(({ video, identity }) => ({ video, setVideoId: identity.setVideoId ?? null }))
            return (await remember(scope, [{ kind: "gather-left", id: handle.id, acct: work.acct, added }], revision)).kind === "remembered"
          }
        }
      )
    }
    const record = undos.get(handle.id)
    if (record?.kind !== handle.kind || record.scope !== scope) return
    const authorized = () => undos.get(handle.id) === record
    return { record, reread: () => (authorized() ? record : undefined), authorized, listed: record.listed }
  }

  // DATA-52: each add with an *added* outcome is one entry, never from a private window, and its Undo removes it.
  function listRecent(
    view: View,
    scope: Scope,
    acct: AccountKey,
    request: AddRequest,
    outcomes: Readonly<Record<PlaylistId, ExplicitOutcome>>,
    undo: UndoHandle | null,
    revision: SessionRevision | undefined
  ) {
    const titles = view.titles(acct)
    const [first, ...rest] = (Object.keys(outcomes) as PlaylistId[]).filter(id => outcomes[id]?.kind === "added").map(id => ({ id, title: titles[id] ?? "" }))
    if (!first) return
    const feature =
      request.via === "auto-add"
        ? "auto-add"
        : request.via === "shortcut"
          ? "shortcuts"
          : request.opener === "playing-now"
            ? request.opener
            : request.via === "quick-save"
              ? "quick-save"
              : request.opener
    note(
      scope,
      [{ kind: "recent-add", acct, entry: { at: ports.now(), video: { id: request.video, title: request.title ?? "" }, playlists: [first, ...rest], feature, ...(undo ? { undo: undo.id } : {}) } }],
      revision
    )
  }

  function featureOf(request: AddRequest): Feature {
    switch (request.via) {
      case "auto-add":
        return { kind: "auto-add" }
      case "shortcut":
        return { kind: "shortcut", shortcut: request.shortcut }
      case "quick-save":
        return { kind: "quick-save", site: request.site, opener: request.opener }
      default:
        return { kind: "picker", opener: request.opener }
    }
  }

  function add(request: AddRequest, origin: Origin, view: View) {
    const progress: Written = { outcomes: {}, held: [], entries: [] }
    const early: Record<PlaylistId, Outcome> = {}
    const scope = scopeOf(origin)
    let feedback = false
    let reportingAccount: AccountKey | null = null
    let playlists: readonly PlaylistId[] = []
    return track<AddReport>(
      async () => {
        const feature = featureOf(request)
        const shared = view.shared(feature)
        feedback = shared.feedback
        const quiet: AddReport = { kind: "report", outcomes: {}, toast: null, feedback, undo: null }
        if (!shared.on) return quiet
        const exec = await ports.execution(origin, request.site)
        if (!exec) return { kind: "no-tab" }
        const acct = exec.acct
        if (acct === null) return request.via === "auto-add" ? quiet : { kind: "signed-out" }
        reportingAccount = acct
        const settings = view.account(feature, acct)
        if (!settings) return { kind: "no-tab" }
        const targets: readonly Target[] =
          "playlist" in request ? [{ playlist: request.playlist }] : request.via === "auto-add" ? settings.targets.filter(({ playlist }) => request.playlists.includes(playlist)) : settings.targets
        if (!targets.length) {
          if (request.via === "auto-add") return quiet
          if (request.via === "quick-save") return { kind: "choose" }
          return { ...quiet, toast: toastPlan({ kind: "no-playlist" }, feedback) }
        }
        const unloaded = await load()
        active()
        if (unloaded) {
          if (request.via === "auto-add") return quiet
          const outcomes: Record<PlaylistId, ExplicitOutcome> = {}
          for (const { playlist } of targets) outcomes[playlist] = { kind: "failed", failure: "not-sent" }
          const toast = request.via === "choose-quick-save" || request.via === "choose-shortcut" ? null : toastPlan({ kind: request.via, outcomes }, feedback)
          return { kind: "report", outcomes, toast, feedback, undo: null }
        }
        pin(exec)
        // Pause is the shared session switch, so a private window obeys it without reading any normal account record.
        if (request.via === "auto-add" && memory("normal").paused) return quiet
        const remaining =
          request.via !== "auto-add"
            ? targets
            : targets.filter(({ playlist, filter }) => {
                if (skipped(scope, acct, playlist, request.video)) {
                  early[playlist] = { kind: "skipped" }
                  return false
                }
                const decision = decide(filter, request.channel)
                if (filter?.on) ports.log?.(`filter ${playlist} ${filter.mode} ${request.channel ?? "unknown"} ${decision === "pass" ? "allowed" : "filtered"}`)
                if (decision === "pass") return true
                early[playlist] = { kind: "filtered", decision }
                return false
              })
        playlists = remaining.map(({ playlist }) => playlist)
        const written = await hold(
          tuples,
          playlists.map(playlist => tuple(acct, playlist, request.video)),
          () => {
            const ready =
              scope !== "private" || request.via !== "auto-add"
                ? playlists
                : playlists.filter(playlist => {
                    if (!skipped(scope, acct, playlist, request.video)) return true
                    early[playlist] = { kind: "skipped" }
                    return false
                  })
            return write(exec, request, acct, scope, ready, settings.created, origin, progress, view)
          }
        )
        active()
        const listed = scope === "normal" && view.recentAdds
        const entries = feature.kind === "picker" ? written.entries.filter(entry => entry.identity.setVideoId !== undefined) : written.entries
        const undo = keep({ kind: "add", acct, site: request.site, auto: request.via === "auto-add", entries, listed }, scope, exec.lane, revisionOf(exec))
        if (listed) listRecent(view, scope, acct, request, written.outcomes, undo, revisionOf(exec))
        if (request.via === "auto-add") {
          const outcomes: Record<PlaylistId, Outcome> = { ...early, ...written.outcomes }
          for (const playlist of written.held) outcomes[playlist] = { kind: "failed", failure: "membership-unreadable" }
          const tab = shownTabs.get(exec.lane) ?? new Set<string>()
          const once = memory(scope).shown
          const session = new Set([...once.global, ...(once.accounts.get(acct) ?? [])])
          const toast = toastPlan({ kind: "auto-add", outcomes, shown: { tab, session } }, feedback)
          for (const key of toast?.remember.tab ?? []) shownTabs.set(exec.lane, tab.add(key))
          const [first, ...rest] = toast?.remember.session ?? []
          if (first !== undefined) note(scope, [{ kind: "shown", acct, keys: [first, ...rest] }], revisionOf(exec))
          return { kind: "report", outcomes, toast, feedback, undo }
        }
        // A choose-mode pick also sets a destination, which the picker owns, so the picker plans that toast once its choice settles.
        const toast = request.via === "choose-quick-save" || request.via === "choose-shortcut" ? null : toastPlan({ kind: request.via, outcomes: written.outcomes }, feedback)
        return { kind: "report", outcomes: written.outcomes, toast, feedback, undo }
      },
      () => ({
        kind: "stopped",
        outcomes: { ...early, ...progress.outcomes },
        pending: playlists.filter(playlist => !Object.hasOwn(progress.outcomes, playlist)),
        feedback,
        toast: null,
        undo: null
      }),
      () => ({ scope, acct: reportingAccount })
    )
  }

  function remove(request: RemoveRequest, origin: Origin, view: View) {
    let removed = false
    let reportingAccount: AccountKey | null = null
    const scope = scopeOf(origin)
    return track<RemoveReport>(
      async () => {
        const { feedback } = view.shared({ kind: "picker", opener: request.opener })
        const exec = await ports.execution(origin, request.site)
        if (!exec) return { kind: "no-tab" }
        const acct = exec.acct
        if (acct === null) return { kind: "signed-out" }
        reportingAccount = acct
        const autoAdd = view.account({ kind: "auto-add" }, acct)?.targets
        if (!autoAdd) return { kind: "failed", failure: "account-changed" }
        if (await load()) return { kind: "failed", failure: "not-sent" }
        pin(exec)
        const key = tuple(acct, request.playlist, request.video)
        return hold(tuples, [key], async (): Promise<RemoveReport> => {
          const found = request.tick?.kind === "add" ? undos.get(request.tick.id) : undefined
          const undo = found?.scope === scope ? found : undefined
          if (request.tick && !undo) return { kind: "failed", failure: "not-sent" }
          if (undo && undo.acct !== acct) return { kind: "failed", failure: "account-changed" }
          const entry = undo?.acct === acct ? undo.entries.find(({ playlist, video }) => playlist === request.playlist && video === request.video) : undefined
          if (request.tick && !entry) return { kind: "failed", failure: "not-sent" }
          const stop = blocked(exec, acct, scope)
          if (stop) return { kind: "failed", failure: stop }
          const membership = await read(exec, acct, scope, request.video)
          learnTitles(view, acct, membership)
          if (membership.kind === "failed") return { kind: "failed", failure: membership.failure }
          if (!lacks(membership, request.playlist)) {
            const failure = await removeOne(
              exec,
              request.site,
              acct,
              scope,
              entry ?? {
                playlist: request.playlist,
                video: request.video,
                identity: { videoId: request.video }
              }
            )
            if (failure) return { kind: "failed", failure }
          }
          removed = true
          note(scope, [{ kind: "forget", acct, playlist: request.playlist, video: request.video }], revisionOf(exec))
          if (undo && entry) undo.entries = undo.entries.filter(item => item !== entry)
          if (autoAdd.some(({ playlist }) => playlist === request.playlist)) await skipAutoAdd(scope, acct, request.playlist, request.video, revisionOf(exec))
          active()
          // Already absent is settled, but creates no inverse write authority.
          const handle = lacks(membership, request.playlist)
            ? null
            : keep(
                {
                  kind: "remove",
                  acct,
                  site: request.site,
                  auto: false,
                  entries: [{ playlist: request.playlist, video: request.video, identity: { videoId: request.video } }],
                  listed: false
                },
                scope,
                exec.lane,
                revisionOf(exec)
              )
          const toast = handle ? toastPlan({ kind: "removed", playlist: request.playlist }, feedback) : null
          return { kind: "removed", playlist: request.playlist, video: request.video, feedback, toast, undo: handle }
        })
      },
      () => ({ kind: "stopped", removed, playlist: request.playlist, video: request.video, undo: null }),
      () => ({ scope, acct: reportingAccount })
    )
  }

  function undo(handle: UndoHandle, origin: Origin) {
    const progress = { completed: 0, of: 0 }
    let reportingAccount: AccountKey | null = null
    const scope = scopeOf(origin)
    const failed = (failure: ExplicitFailure): UndoReport => ({
      kind: "failed",
      ...progress,
      failure,
      toast: toastPlan({ kind: "undo-failed" }, true)
    })
    return track<UndoReport>(
      async () => {
        if (await load()) return failed("not-sent")
        const reopenOnly = handle.kind === "gather" ? reopenRecord(scope, handle.id) : undefined
        if (reopenOnly) {
          const exec = await ports.execution(origin, "www")
          if (!exec) return { kind: "no-tab" }
          if (exec.acct !== reopenOnly.acct) return failed("account-changed")
          return hold<UndoReport>(tuples, [`reopen ${scope} ${handle.id}`], async () => {
            const current = reopenRecord(scope, handle.id)
            return current ? undoReopen(scope, current) : { kind: "expired" }
          })
        }
        const source = undoSource(handle, scope)
        if (!source) return { kind: "expired" }
        const { record, authorized } = source
        reportingAccount = record.acct
        progress.of = record.entries.length
        const exec = await ports.execution(origin, record.site)
        if (!exec) return { kind: "no-tab" }
        if (exec.acct === null) return { kind: "signed-out" }
        pin(exec)
        const stop = exec.acct === record.acct ? blocked(exec, record.acct, scope) : "account-changed"
        if (stop) return failed(stop)
        return hold(
          tuples,
          record.entries.map(({ playlist, video }) => tuple(record.acct, playlist, video)),
          async (): Promise<UndoReport> => {
            active()
            const work = source.reread()
            if (!work) return { kind: "expired" }
            progress.of = work.entries.length
            if (work.auto) for (const { playlist, video } of work.entries) await skipAutoAdd(scope, work.acct, playlist, video, revisionOf(exec))
            const failure =
              work.kind === "remove"
                ? await undoRemoval(exec, work, scope, origin, progress, authorized)
                : work.kind === "gather"
                  ? await undoGather(exec, work, scope, progress, authorized)
                  : await undoAdd(exec, work, scope, progress, authorized)
            if (source.leave && !(await source.leave(work, revisionOf(exec)))) return failed(failure ?? "not-sent")
            active()
            if (failure) return failed(failure)
            undos.delete(handle.id)
            if (source.listed) note(scope, [{ kind: "recent-add-undone", acct: work.acct, undo: handle.id }], revisionOf(exec))
            return work.reopen ? { kind: "undone", reopen: work.reopen } : { kind: "undone" }
          }
        )
      },
      () => ({ kind: "stopped", ...progress }),
      () => ({ scope, acct: reportingAccount })
    )
  }

  async function undoRemoval(exec: Execution, record: Undo, scope: Scope, origin: Origin, progress: { completed: number }, authorized: () => boolean): Promise<ExplicitFailure | null> {
    const entry = record.entries[0]
    if (!entry) return null
    const membership = await read(exec, record.acct, scope, entry.video)
    if (membership.kind === "failed") return membership.failure
    if (!holds(membership, entry.playlist)) {
      const [outcome] = await addOne(exec, record.site, record.acct, scope, entry.playlist, entry.video, origin, ports.owner, authorized)
      if (outcome.kind === "failed") return outcome.failure
    }
    record.entries = []
    progress.completed++
    return null
  }

  async function undoAdd(exec: Execution, record: Undo, scope: Scope, progress: { completed: number }, authorized: () => boolean): Promise<ExplicitFailure | null> {
    const first = record.entries[0]
    if (!first) return null
    const membership = await read(exec, record.acct, scope, first.video)
    if (membership.kind === "failed") return membership.failure
    let failure: ExplicitFailure | null = null
    for (const entry of [...record.entries]) {
      const result = lacks(membership, entry.playlist) ? null : await removeOne(exec, record.site, record.acct, scope, entry, authorized)
      if (result) failure ??= result
      else {
        note(scope, [{ kind: "forget", acct: record.acct, playlist: entry.playlist, video: entry.video }], revisionOf(exec))
        record.entries = record.entries.filter(item => item !== entry)
        progress.completed++
      }
    }
    return failure
  }

  async function undoGather(exec: Execution, record: Undo, scope: Scope, progress: { completed: number }, authorized: () => boolean): Promise<ExplicitFailure | null> {
    const first = record.entries[0]
    if (!first) return null
    const membership = await read(exec, record.acct, scope, first.video)
    if (membership.kind === "failed") return membership.failure
    if (membership.kind !== "rows") return "unconfirmed"
    // A short count cannot identify the entries YouTube removed. Resolve each one before a fresh Undo.
    if (record.recheck) {
      const outstanding: Entry[] = []
      for (const entry of record.entries) {
        const fresh = entry === first ? membership : await read(exec, record.acct, scope, entry.video)
        if (fresh.kind === "failed") return fresh.failure
        if (holds(fresh, entry.playlist)) outstanding.push(entry)
        else if (!lacks(fresh, entry.playlist)) return "unconfirmed"
        else note(scope, [{ kind: "forget", acct: record.acct, playlist: entry.playlist, video: entry.video }], revisionOf(exec))
      }
      record.entries = outstanding
    }
    while (record.entries.length) {
      const next = record.entries[0]
      if (!next) break
      if (next.identity.setVideoId === undefined) {
        const fresh = next === first ? membership : await read(exec, record.acct, scope, next.video)
        if (fresh.kind === "failed") return fresh.failure
        const failure = lacks(fresh, next.playlist) ? null : await removeOne(exec, record.site, record.acct, scope, next, authorized)
        if (failure) return failure
        note(scope, [{ kind: "forget", acct: record.acct, playlist: next.playlist, video: next.video }], revisionOf(exec))
        record.entries.shift()
        progress.completed++
        continue
      }
      const chunk: Entry[] = []
      for (const entry of record.entries) {
        if (chunk.length === CHUNK || entry.identity.setVideoId === undefined) break
        chunk.push(entry)
      }
      const setVideoIds = chunk.flatMap(entry => (entry.identity.setVideoId === undefined ? [] : [entry.identity.setVideoId]))
      const answer = await send(
        exec,
        record.acct,
        scope,
        () =>
          exec.run.removeBatch({
            job: { kind: "removeBatch", playlistId: next.playlist, setVideoIds },
            acct: record.acct
          }),
        authorized
      )
      if (answer.kind === "held") return answer.failure
      if (answer.kind === "fact") return observe(exec, record.acct, scope, answer.fact)
      if (!answer.result.ok) return observe(exec, record.acct, scope, failureOf(answer.result))
      progress.completed += answer.result.data.removed
      if (answer.result.data.removed < chunk.length) return "unconfirmed"
      for (const entry of chunk) note(scope, [{ kind: "forget", acct: record.acct, playlist: entry.playlist, video: entry.video }], revisionOf(exec))
      record.entries = record.entries.slice(chunk.length)
    }
    return null
  }

  function batch(request: BatchRequest, origin: Origin, view: View) {
    let reportingAccount: AccountKey | null = null
    const videos = [...new Set(request.videos)]
    const outcomes = new Map<VideoId, VideoOutcome>()
    const scope = scopeOf(origin)
    const observed = () =>
      videos.flatMap(video => {
        const outcome = outcomes.get(video)
        return outcome ? [{ video, outcome }] : []
      })
    return track<BatchReport>(
      async () => {
        const exec = await ports.execution(origin, "www", request.acct)
        if (!exec) return { kind: "no-tab" }
        const acct = exec.acct
        if (acct === null) return { kind: "signed-out" }
        reportingAccount = acct
        if (request.acct !== undefined && request.acct !== acct) {
          for (const video of videos) outcomes.set(video, { kind: "failed", failure: "account-changed" })
          return { kind: "report", outcomes: observed(), undo: null, ...(request.hasAlternate ? { canSwitch: true } : {}) }
        }
        if (await load()) {
          for (const video of videos) outcomes.set(video, { kind: "failed", failure: "not-sent" })
          return { kind: "report", outcomes: observed(), undo: null }
        }
        pin(exec)
        return hold(
          tuples,
          videos.map(video => tuple(acct, request.playlist, video)),
          async (): Promise<BatchReport> => {
            const fail = (list: readonly VideoId[], failure: Failure) => {
              for (const video of list) outcomes.set(video, { kind: "failed", failure })
            }
            // The same video may have been refused or left for review while this window waited for the other gather.
            const previous = memory(scope).gather
            const underReview = new Set(previous.review.filter(row => row.acct === acct && row.playlist === request.playlist).map(row => row.video))
            const sending: VideoId[] = []
            const checked = (done: number) => {
              try {
                request.progress?.(done, videos.length)
              } catch {}
            }
            for (const [done, video] of videos.entries()) {
              const stop = blocked(exec, acct, scope)
              if (stop) fail([video], stop)
              else if (request.auto && underReview.has(video)) fail([video], "unconfirmed")
              else if (request.auto && previous.refused.get(acct)?.has(video)) fail([video], "refused")
              else if (!request.sources && isRecent(scope, acct, request.playlist, video)) outcomes.set(video, { kind: "already-in" })
              else {
                const membership = await read(exec, acct, scope, video)
                if (membership.kind === "failed") fail([video], membership.failure)
                else if (holds(membership, request.playlist)) outcomes.set(video, { kind: "already-in" })
                else if (!lacks(membership, request.playlist) || isRecent(scope, acct, request.playlist, video)) fail([video], "membership-unreadable")
                else sending.push(video)
              }
              checked(done + 1)
            }
            const entries: Entry[] = []
            const dispatched = new Set<VideoId>()
            const pending = new Set<VideoId>()
            const reserve = async (chunk: readonly VideoId[]) => {
              if (!request.sources || scope === "private") return true
              const selected = new Set(chunk)
              const replace = request.sources.tabs.filter(row => selected.has(row.video)).map(({ tabId }) => ({ tabId, video: null }))
              // Before delivery only tab IDs are needed. A worker restart must leave those tabs alone.
              const edit: SessionEdit = { kind: "gather-review", acct, playlist: request.playlist, replace, pending: replace }
              return (await remember(scope, [edit], revisionOf(exec))).kind === "remembered"
            }
            if (request.current && !(await request.current())) {
              fail(videos, "not-sent")
              sending.length = 0
            }
            for (let start = 0; start < sending.length; start += CHUNK) {
              const chunk = sending.slice(start, start + CHUNK)
              const later = sending.slice(start + CHUNK)
              const stop = blocked(exec, acct, scope)
              if (stop) {
                fail([...chunk, ...later], stop)
                break
              }
              if (!(await reserve(chunk))) {
                fail([...chunk, ...later], "not-sent")
                break
              }
              for (const video of chunk) pending.add(video)
              const answer = await send(exec, acct, scope, async () => {
                if (request.current && !(await request.current())) return { kind: "fact", fact: "not-sent" } as const
                return exec.run.addBatch({ job: { kind: "addBatch", playlistId: request.playlist, videoIds: chunk }, acct })
              })
              if (answer.kind === "result" || answer.kind === "observed") for (const video of chunk) dispatched.add(video)
              const failure = answer.kind === "held" ? answer.failure : answer.kind === "fact" ? answer.fact : answer.kind === "result" && !answer.result.ok ? batchFailure(answer.result) : null
              if (failure !== null) {
                if (failure === "missing" || failure === "full") mark(view, { acct, playlist: request.playlist, mark: failure }, origin)
                const seen = observe(exec, acct, scope, failure)
                fail(chunk, seen)
                fail(later, unsent(seen))
                break
              }
              const results = answer.kind === "observed" ? answer.results : answer.kind === "result" && answer.result.ok ? answer.result.data.results : []
              // Normalized observations still have to answer this exact request in its order.
              if (results.length !== chunk.length || results.some((result, index) => result.videoId !== chunk[index])) {
                fail(chunk, "unrecognised")
                fail(later, "not-sent")
                break
              }
              for (const result of results) {
                if ("fact" in result) {
                  outcomes.set(result.videoId, result.fact === "duplicate" ? { kind: "already-in" } : { kind: "failed", failure: "refused" })
                } else if (result.setVideoId === undefined) {
                  if (result.failure.status === "STATUS_VIDEO_ALREADY_IN_PLAYLIST") outcomes.set(result.videoId, { kind: "already-in" })
                  else {
                    const failure = batchFailure(result.failure)
                    if (failure === "missing" || failure === "full") mark(view, { acct, playlist: request.playlist, mark: failure }, origin)
                    outcomes.set(result.videoId, { kind: "failed", failure: observe(exec, acct, scope, failure) })
                  }
                } else {
                  outcomes.set(result.videoId, { kind: "added" })
                  const identity: RemovalIdentity = result.setVideoId !== null ? { setVideoId: result.setVideoId } : { videoId: result.videoId }
                  entries.push({ playlist: request.playlist, video: result.videoId, identity })
                  note(scope, [{ kind: "recent", tuple: { acct, playlist: request.playlist, video: result.videoId, at: ports.now() } }], revisionOf(exec))
                }
              }
              if (results.some(result => result.setVideoId !== undefined)) mark(view, { acct, playlist: request.playlist, mark: "clear" }, origin)
              if (request.sources && chunk.some(video => needsReview(outcomes.get(video)))) {
                fail(later, "not-sent")
                break
              }
            }
            active()
            const batch = observed()
            // Membership alone settles no close plan while another tab can still take over.
            if (
              request.hasAlternate &&
              !dispatched.size &&
              batch.some(({ outcome }) => outcome.kind === "failed") &&
              batch.every(
                ({ outcome }) =>
                  outcome.kind === "already-in" || (outcome.kind === "failed" && ["not-sent", "account-changed", "account-refused", "unrecognised", "membership-unreadable"].includes(outcome.failure))
              )
            ) {
              const replace = request.sources?.tabs.filter(row => pending.has(row.video)).map(({ tabId }) => ({ tabId, video: null })) ?? []
              if (replace.length && scope === "normal") {
                const restore = previous.review.filter(row => row.acct === acct && row.playlist === request.playlist && row.video === null && replace.some(tab => tab.tabId === row.tabId))
                await remember(scope, [{ kind: "gather-review", acct, playlist: request.playlist, replace, pending: restore }], revisionOf(exec))
              }
              return { kind: "report", outcomes: batch, undo: null, canSwitch: true }
            }
            const review: SessionEdit[] = []
            // Only dispatched videos can have a lost reply. A read can explain what happened, never authorize a close or an Undo.
            if (request.sources) {
              const uncertain = new Map<VideoId, ReviewMembership>()
              for (const [video, outcome] of outcomes) {
                if (outcome.kind !== "failed" || !dispatched.has(video) || !needsReview(outcome)) continue
                const fresh = await read(exec, acct, scope, video)
                outcome.membership = holds(fresh, request.playlist) ? "present" : lacks(fresh, request.playlist) ? "absent" : "unverified"
                uncertain.set(video, outcome.membership)
              }
              if (scope === "normal") {
                const { id, windowId, at, tabs } = request.sources
                const affected = tabs.filter(row => pending.has(row.video) || outcomes.get(row.video)?.kind === "already-in")
                const unresolved = affected.flatMap(row => {
                  const membership = uncertain.get(row.video) ?? (underReview.has(row.video) && outcomes.get(row.video)?.kind === "failed" ? "unverified" : null)
                  return membership ? [{ ...row, attempt: { id, windowId, at, membership } }] : []
                })
                if (affected.length) review.push({ kind: "gather-review", acct, playlist: request.playlist, replace: affected, pending: unresolved })
              }
            }
            const plan = request.record ? await request.record(batch) : null
            active()
            const undo = await keepGather(scope, acct, request.playlist, entries, revisionOf(exec), request.auto, plan, view.recentAdds, review)
            return { kind: "report", outcomes: batch, undo, ...(exec.served ? { served: exec.served() } : {}) }
          }
        )
      },
      () => ({ kind: "stopped", outcomes: observed(), pending: videos.filter(video => !outcomes.has(video)), undo: null }),
      () => ({ scope, acct: reportingAccount })
    )
  }

  function pause(paused: boolean) {
    return track<MemoryReport>(
      async () => (await load()) ?? remember("normal", [{ kind: "pause", paused }]),
      () => ({ kind: "stopped" })
    )
  }

  function skip(request: SkipRequest, origin: Origin) {
    const scope = scopeOf(origin)
    return track<MemoryReport>(
      async () => {
        const revision = scope === "private" ? facts.revision() : undefined
        return (
          (await load()) ??
          remember(
            scope,
            [request.kind === "skip" ? { kind: "skip", acct: request.acct, video: request.video, playlists: request.playlists } : { kind: "unskip", acct: request.acct, video: request.video }],
            revision ?? facts.revision()
          )
        )
      },
      () => ({ kind: "stopped" })
    )
  }

  function release(handle: UndoHandle): void {
    if (handle.kind !== "gather" && undos.get(handle.id)?.kind === handle.kind) undos.delete(handle.id)
  }

  function readPrivateSkips(request: PrivateSkipRequest): Promise<PrivateSkipRead> {
    const { context, revision } = request
    if (
      context.tab.incognito !== true ||
      !Number.isSafeInteger(context.tab.tabId) ||
      context.tab.tabId < 0 ||
      !isTabPing(context.info) ||
      !context.info.signedIn ||
      context.info.site !== context.tab.site
    ) {
      return Promise.resolve({ kind: "unavailable", reason: "context" })
    }
    const acct = context.info.acct
    return track<PrivateSkipRead>(
      async () => {
        if (await load()) return { kind: "unavailable", reason: "session" }
        if (halted) return { kind: "unavailable", reason: "disposed" }
        if (!ports.owner.writable()) return { kind: "unavailable", reason: "held" }
        if (!facts.current(revision, acct)) return { kind: "unavailable", reason: "revision" }
        return { kind: "skips", entries: facts.privateSkips(acct) }
      },
      () => ({ kind: "unavailable", reason: "disposed" })
    )
  }

  // Called when a tab starts a new page load. The earlier load's toasts and once-per-tab memory end with it.
  function releaseTab(lane: string): void {
    shownTabs.delete(lane)
    requests.releaseLane(lane)
    for (const [id, record] of undos) if (record.lane === lane) undos.delete(id)
  }

  function quiesce(): Promise<void> {
    if (!draining) {
      revoke()
      draining = Promise.allSettled([...running]).then(() => undefined)
    }
    return draining
  }

  return {
    add,
    remove,
    undo,
    batch,
    settle,
    pause,
    skip,
    readPrivateSkips,
    release,
    releaseTab,
    quiesce,
    subscribePrivateSkips: facts.subscribePrivateSkips
  }
}

function needsReview(outcome: VideoOutcome | undefined): boolean {
  return outcome?.kind === "failed" && ["unconfirmed", "unrecognised", "account-changed", "signed-out"].includes(outcome.failure)
}

function batchFailure(failure: Parameters<typeof failureOf>[0]): Failure {
  if (failure.http === 429) return "rate-limited"
  switch (failure.status) {
    case "STATUS_VIDEO_UNAVAILABLE":
    case "STATUS_VIDEO_NOT_FOUND":
      return "refused"
    case "STATUS_PLAYLIST_FULL":
      return "full"
    case "STATUS_PLAYLIST_NOT_FOUND":
      return "missing"
    default:
      return failureOf(failure)
  }
}

// What a failed chunk means for the chunks behind it, which were never sent.
function unsent(failure: ExplicitFailure): ExplicitFailure {
  switch (failure) {
    case "rate-limited":
      return "paused"
    case "unconfirmed":
    case "unrecognised":
      return "not-sent"
    default:
      return failure
  }
}
