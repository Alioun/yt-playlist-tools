import { queueRisk, type QueueEdit, type QueueView, type Standalone } from "../../shared/contracts/playing-queue"
import type { BreakageKind, JobFailure, JobOf, QueueListId, SetVideoId } from "../../shared/contracts"
import type { PageJobResult } from "../../shared/contracts/page"
import type { VideoId } from "../../shared/model/validation"
import { hasQueueList, isQueueToast, parseQueueAnswer, parseQueueCard, parseQueuePanel, parseQueueRowCommand } from "../parsers/www-queue"
import type { QueueAnswer, QueueCard, QueuePanel } from "../parsers/www-queue"
import { parseTargetVideo } from "../read-parsers"
import type { GatewayClock, JobScope } from "./lanes"
import type { AttemptContext, Dispatch, HttpAnswer, PageUiRoute, RequestRoute } from "./port"
import { queueAddEdit, queueList, queueMoveAfter, queueRefresh, queueRemoveEdit } from "./requests"
import type { QueueCommand } from "./requests"

export interface WwwQueuePort {
  watchToken?(): string | undefined
  has(): boolean
  resolve(endpoint: Record<string, unknown>, context: AttemptContext): Dispatch | Promise<Dispatch>
  /** Every place YouTube keeps queue data: each playlist panel's, then its playlist manager's. */
  panel(): unknown
  connected(target: Element): boolean
  onAction(seen: (detail: unknown) => void): () => void
  /** Calls changed each time YouTube says its queue data changed. The new data is readable inside the call. */
  onPlaybackChange?(changed: () => void): () => void
  onPanel(changed: () => void): () => void
  /** Moves the next menu YouTube opens from the card's own button to the viewport point, and reports that it opened. */
  onMenu(target: Element, at: { x: number; y: number }, opened: () => void): () => void
  openMenu(target: Element): unknown
}
export type QueueRoutes = { add: RequestRoute; undo: RequestRoute; next: RequestRoute; list: RequestRoute; menu: PageUiRoute }
type Outcome = { kind: "answer"; answer: HttpAnswer; parsed: QueueAnswer } | { kind: "lost" } | { kind: "timeout" }
type Dispatched =
  | { kind: "not-sent"; cause: "missing" | "preflight" }
  | { kind: "blocked"; failure: JobFailure }
  | { kind: "sent"; outcome(): Outcome | undefined; settled: Promise<Outcome>; stop(): void }

export const confirmWindow = 2_000
export const menuWindow = 1_000
const confirmChecks = [0, 150, 400, 800, 1_300, 2_000]
// An add is two requests in a row before its entry shows. Live that takes about 1.1 s, and took 2.9 s on a slow page.
const addWindow = 5_000
const addChecks = [...confirmChecks, 3_000, 4_000, 5_000]
const listChecks = [0, 250, 750, 1_500, 3_000, 5_000, 7_500]
const removalAnswer = 1_500
const laneMargin = 100
const unavailable: JobFailure = { ok: false, reason: "unavailable" }
const unconfirmed: JobFailure = { ok: false, reason: "unconfirmed" }

export function createWwwQueue(options: {
  port: WwwQueuePort
  clock: GatewayClock
  routes: QueueRoutes
  playing(): QueueView | null
  standalone(): Standalone | undefined
  card(target: Element): unknown
  check(): JobFailure | null
  /** The gateway's rule for which refusals count as breakage, so queue edits and playlist requests share it. */
  rejects(failure: JobFailure): boolean
  notice(kind: BreakageKind, route: RequestRoute | PageUiRoute, raw?: unknown): void
}) {
  const { port, clock, routes, notice } = options
  const menus = new Set<() => void>()
  let disposed = false

  const proofs = new Map<SetVideoId, { listId: QueueListId; videoId: VideoId; stop(): void }>()
  function panel(route: RequestRoute): QueuePanel | undefined {
    let raw: unknown
    try {
      raw = port.panel()
    } catch {
      notice("threw", route)
      return undefined
    }
    const value = parseQueuePanel(raw)
    if (!value && hasQueueList(raw)) notice("unrecognised", route, raw)
    return value
  }
  function listen(scope: JobScope, route: RequestRoute | PageUiRoute, seen: (detail: unknown) => void): () => void {
    let stop = () => {}
    try {
      stop = port.onAction(seen)
    } catch {
      notice("threw", route)
    }
    const release = () => {
      const current = stop
      stop = () => {}
      try {
        current()
      } catch {}
    }
    const unregister = scope.onClose(release)
    return () => {
      unregister()
      release()
    }
  }
  function send(command: QueueCommand, scope: JobScope, route: RequestRoute): Promise<Dispatched> {
    return new Promise(resolveDispatch => {
      let active = true
      let dispatched = false
      let outcome: Outcome | undefined
      let cancel = () => {}
      let stopTimer = () => {}
      let stopScope = () => {}
      let settle: (value: Outcome) => void = () => {}
      const settled = new Promise<Outcome>(resolve => {
        settle = resolve
      })
      const sent = (): Dispatched => ({ kind: "sent", outcome: () => outcome, settled, stop: () => finish({ kind: "timeout" }) })
      const finish = (value: Outcome | Exclude<Dispatched, { kind: "sent" }>) => {
        if (!active) return
        active = false
        stopTimer()
        stopScope()
        try {
          cancel()
        } catch {}
        if (value.kind === "not-sent" || value.kind === "blocked") {
          resolveDispatch(value)
          return
        }
        outcome = value
        settle(value)
        if (!dispatched) {
          dispatched = true
          resolveDispatch(sent())
        }
      }
      const context: AttemptContext = {
        check: () => options.check() ?? (!active || !scope.active || disposed ? { ok: false, reason: "unconfirmed" } : null),
        notice: kind => {
          if (active && scope.active) notice(kind, route)
        },
        observe() {}
      }
      stopScope = scope.onClose(() => finish({ kind: "timeout" }))
      if (!active) return
      stopTimer = clock.after(scope.remaining(), () => finish({ kind: "timeout" }))
      const blocked = context.check()
      if (blocked) {
        finish({ kind: "blocked", failure: blocked })
        return
      }
      try {
        Promise.resolve(port.resolve(command.endpoint, context)).then(
          dispatch => {
            if (dispatch.kind !== "pending") {
              finish(dispatch)
              return
            }
            cancel = dispatch.cancel
            if (!active) {
              try {
                cancel()
              } catch {}
              return
            }
            dispatched = true
            resolveDispatch(sent())
            void dispatch.answer.then(
              answer => finish({ kind: "answer", answer, parsed: parseQueueAnswer(answer.body) }),
              () => finish({ kind: "timeout" })
            )
          },
          () => finish({ kind: "lost" })
        )
      } catch {
        finish({ kind: "lost" })
      }
    })
  }
  /** Looks at each check offset, and again when wake settles or the queue's data changes, so neither waits for the next offset. */
  function observe(scope: JobScope, checks: readonly number[], limit: number, look: () => boolean, wake?: Promise<unknown>): Promise<boolean> {
    return new Promise(resolve => {
      const start = clock.now()
      let active = true
      let stopTimer = () => {}
      let stopScope = () => {}
      let stopPanel = () => {}
      const end = Math.max(0, Math.min(limit, scope.remaining() - laneMargin))
      const offsets = checks.filter(offset => offset < end).concat(end)
      const finish = (found: boolean) => {
        if (!active) return
        active = false
        stopTimer()
        stopScope()
        try {
          stopPanel()
        } catch {}
        resolve(found)
      }
      stopScope = scope.onClose(() => finish(false))
      if (!active) return
      let index = 0
      const step = () => {
        if (!active) return
        if (!scope.active || disposed) {
          finish(false)
          return
        }
        let found = false
        try {
          found = look()
        } catch {
          found = false
        }
        if (found) {
          finish(true)
          return
        }
        index++
        const next = offsets[index]
        if (next === undefined) {
          finish(false)
          return
        }
        stopTimer = clock.after(Math.max(0, next - (clock.now() - start)), step)
      }
      // An extra look keeps the same next offset.
      const early = () => {
        stopTimer()
        index--
        step()
      }
      try {
        stopPanel = port.onPanel(early)
      } catch {}
      step()
      void wake?.then(early, early)
    })
  }
  function rejected(outcome: Outcome | undefined): JobFailure | undefined {
    if (outcome?.kind !== "answer") return undefined
    const { http } = outcome.answer,
      { status } = outcome.parsed
    if (http >= 400 || status === "STATUS_FAILED") {
      return { ok: false, reason: "failed", ...(http >= 400 && http <= 599 ? { http } : {}), ...(status ? { status } : {}) }
    }
    return undefined
  }
  function refused(failure: JobFailure, route: RequestRoute): void {
    if (options.rejects(failure)) notice("rejected", route)
  }
  function notSent(sent: Dispatched, route: RequestRoute): JobFailure | undefined {
    if (sent.kind === "blocked") return sent.failure
    if (sent.kind === "not-sent") {
      notice(sent.cause === "missing" ? "missing" : "threw", route)
      return unavailable
    }
    return undefined
  }
  function uncertain(outcome: Outcome | undefined, route: RequestRoute): void {
    if (outcome?.kind === "lost") notice("threw", route)
    else if (outcome === undefined || outcome.kind === "timeout") notice("timeout", route)
  }
  function within(settled: Promise<Outcome>, scope: JobScope, ms: number): Promise<void> {
    return new Promise(resolve => {
      let active = true
      let stopTimer = () => {}
      let stopScope = () => {}
      const done = () => {
        if (!active) return
        active = false
        stopTimer()
        stopScope()
        resolve()
      }
      stopScope = scope.onClose(done)
      if (!active) return
      stopTimer = clock.after(Math.max(0, Math.min(ms, scope.remaining() - laneMargin)), done)
      void settled.then(done, done)
    })
  }

  /**
   * YouTube can give the renderer another video while the job waits for the lane, so the card is read once, when the job arrives.
   * An end-screen card has no card data. Without a target the named video goes to the queue's list, so it needs the queue panel.
   */
  function add(job: JobOf<"queueAdd">, target: Element | undefined): JobFailure | ((scope: JobScope) => Promise<PageJobResult<JobOf<"queueAdd">>>) {
    const route = routes.add
    if (!target) return scope => addCard({ videoId: job.videoId }, scope)
    if (!connected(target)) return unavailable
    let raw: unknown
    try {
      raw = options.card(target)
    } catch {
      notice("item-unrecognised", route)
      return unavailable
    }
    const card = parseQueueCard(raw)
    if (!card) {
      notice("item-unrecognised", route, raw)
      return unavailable
    }
    // YouTube gave the renderer another video since the click.
    if (card.videoId !== job.videoId) return unavailable
    return scope => addCard(card, scope)
  }
  async function addCard(card: { readonly videoId: VideoId; readonly command?: QueueCard["command"] }, scope: JobScope): Promise<PageJobResult<JobOf<"queueAdd">>> {
    const route = routes.add
    const before = panel(route)
    const request = before ? queueAddEdit(before.listId, card.videoId) : card.command ? { endpoint: card.command } : undefined
    if (!request) return unavailable
    const known = new Set(before?.entries.map(entry => entry.setVideoId))
    let noisy = false
    const stopActions = listen(scope, route, detail => {
      if (isQueueToast(detail)) noisy = true
    })
    const sent = await send(request, scope, route)
    try {
      const blocked = notSent(sent, route)
      if (blocked || sent.kind !== "sent") return blocked ?? unavailable
      let failure: JobFailure | undefined
      let undo: { listId: QueueListId; setVideoId: SetVideoId } | undefined
      let confirmed = false
      const look = () => {
        const outcome = sent.outcome()
        failure = rejected(outcome)
        if (failure) return true
        if (outcome?.kind === "answer" && outcome.parsed.noisy) noisy = true
        // YouTube's answer to our edit names the entry it added, about a second before the queue's data refreshes to show it.
        const answered = outcome?.kind === "answer" && outcome.parsed.status === "STATUS_SUCCEEDED" && outcome.parsed.videoId === card.videoId ? outcome.parsed.setVideoId : undefined
        if (before && answered) {
          confirmed = true
          undo = { listId: before.listId, setVideoId: answered }
          return true
        }
        // Otherwise only the queue's own data confirms. YouTube opens the miniplayer before a first add is answered, and when it fails.
        const after = panel(route)
        if (!after || (before && after.listId !== before.listId)) return false
        const fresh = after.entries.filter(entry => entry.videoId === card.videoId && !known.has(entry.setVideoId))
        const returned = outcome?.kind === "answer" ? outcome.parsed.setVideoId : undefined
        const entry = returned === undefined ? (fresh.length === 1 ? fresh[0] : undefined) : fresh.find(item => item.setVideoId === returned)
        if (fresh.length === 0 || (returned !== undefined && !entry)) return false
        confirmed = true
        undo = entry ? { listId: after.listId, setVideoId: entry.setVideoId } : undefined
        return true
      }
      await observe(scope, addChecks, addWindow, look, sent.settled)
      const outcome = sent.outcome()
      if (outcome?.kind === "answer" && outcome.parsed.noisy) noisy = true
      if (failure) {
        refused(failure, route)
        return failure
      }
      if (!scope.active || disposed) return { ok: false, reason: "unconfirmed" }
      if (!confirmed) {
        // No answer isn't a timeout here. The card's own command never answers, and this stops listening well inside the job's budget.
        if (outcome?.kind === "lost") notice("threw", route)
        return { ok: true, data: { confirmed: false, quiet: !noisy }, route: route.id }
      }
      if (noisy && before) notice("quiet-route-noisy", route)
      return { ok: true, data: { confirmed: true, quiet: !noisy, ...(undo ? { undo } : {}) }, route: route.id }
    } finally {
      if (sent.kind === "sent") sent.stop()
      stopActions()
    }
  }

  async function edit(job: QueueEdit, route: RequestRoute, scope: JobScope): Promise<PageJobResult<JobOf<"playingQueue">>> {
    if (job.kind === "create") {
      const watch = options.standalone()
      if (!watch || watch.player !== job.player || watch.videoId !== job.current) return unavailable
      if (job.current === job.videoId && !job.allow) return { ok: true, data: { kind: "confirm", risk: "now" }, route: route.id }
      const sent = await send(queueList([job.videoId], "watch"), scope, route)
      if (sent.kind !== "sent") return notSent(sent, route) ?? unavailable
      try {
        // The create command has no entry receipt. Only report what this player now shows.
        const observed = () => {
          const now = options.playing()
          return now?.playing &&
            now.complete &&
            now.videoId === job.current &&
            now.entries.length === 2 &&
            now.entries[0]?.setVideoId === now.current &&
            now.entries[1]?.videoId === job.videoId &&
            port.watchToken?.() === job.player
            ? now.listId
            : undefined
        }
        await observe(scope, addChecks, addWindow, () => !!observed(), sent.settled)
        const listId = observed()
        return scope.active && listId ? { ok: true, data: { kind: "observed", listId }, route: route.id } : unconfirmed
      } finally {
        sent.stop()
      }
    }
    const before = options.playing()
    if (!before || before.listId !== job.listId) return unavailable
    const { listId, videoId } = job
    if (job.kind === "undo") {
      const proof = proofs.get(job.setVideoId)
      if (
        !proof ||
        proof.listId !== listId ||
        proof.videoId !== videoId ||
        !before.complete ||
        before.current === job.setVideoId ||
        !before.entries.some(e => e.setVideoId === job.setVideoId && e.videoId === videoId)
      )
        return unavailable
      proof.stop()
      const removal = await send(queueRemoveEdit(listId, job.setVideoId), scope, route)
      if (removal.kind !== "sent") return notSent(removal, route) ?? unavailable
      try {
        await within(removal.settled, scope, removalAnswer)
        const refusal = rejected(removal.outcome())
        if (refusal) return refusal
        if (options.playing()?.listId !== listId) return unconfirmed
        const refresh = await send(queueRefresh(listId), scope, route)
        try {
          const gone = await observe(scope, confirmChecks, confirmWindow, () => {
            const now = options.playing()
            return now?.listId === listId && now.complete && !now.entries.some(e => e.setVideoId === job.setVideoId)
          })
          return gone ? { ok: true, data: { kind: "removed" }, route: route.id } : unconfirmed
        } finally {
          if (refresh.kind === "sent") refresh.stop()
        }
      } finally {
        removal.stop()
      }
    }
    if (job.playing !== before.playing) return unavailable
    const risk = queueRisk(before, videoId)
    if (risk && job.allow !== risk) return { ok: true, data: { kind: "confirm", risk }, route: route.id }

    // A snapshot after playback advances cannot prove that the new entry never played. Start observing before dispatch.
    let safe = !!port.onPlaybackChange && before.complete
    let claimed: SetVideoId | undefined
    const stops: (() => void)[] = []
    function invalidate() {
      safe = false
      if (claimed && proofs.get(claimed)?.stop === invalidate) proofs.delete(claimed)
      for (const stop of stops.splice(0)) stop()
    }
    let retained = false
    try {
      if (safe && port.onPlaybackChange) {
        stops.push(port.onPlaybackChange(invalidate))
        stops.push(
          port.onPanel(() => {
            try {
              const now = options.playing()
              if (
                !now?.complete ||
                now.listId !== listId ||
                now.current !== before.current ||
                now.videoId !== before.videoId ||
                (claimed && !now.entries.some(e => e.setVideoId === claimed && e.videoId === videoId))
              )
                invalidate()
            } catch {
              invalidate()
            }
          })
        )
      }
      const sent = await send(queueAddEdit(listId, videoId), scope, route)
      if (sent.kind !== "sent") return notSent(sent, route) ?? unavailable
      try {
        await within(sent.settled, scope, addWindow)
        const result = sent.outcome()
        const refusal = rejected(result)
        if (refusal) return refusal
        if (result?.kind !== "answer" || result.parsed.status !== "STATUS_SUCCEEDED" || result.parsed.videoId !== videoId) return unconfirmed
        const id = result.parsed.setVideoId
        if (!id || before.entries.some(e => e.setVideoId === id)) return unconfirmed
        const visible = await observe(scope, confirmChecks, confirmWindow, () => {
          const now = options.playing()
          return now?.listId === listId && now.entries.some(e => e.setVideoId === id && e.videoId === videoId)
        })
        const after = options.playing()
        if (!visible || !after || after.listId !== listId || !scope.active) return unconfirmed
        if (safe && after.complete && after.current === before.current && after.videoId === before.videoId && after.entries.some(e => e.setVideoId === id && e.videoId === videoId)) {
          claimed = id
          proofs.get(id)?.stop()
          proofs.set(id, { listId, videoId, stop: invalidate })
          stops.push(clock.after(30_000, invalidate))
          retained = true
        }
        return { ok: true, data: { kind: "added", setVideoId: id, undo: retained }, route: route.id }
      } finally {
        sent.stop()
      }
    } finally {
      if (!retained) invalidate()
    }
  }

  async function undo(job: JobOf<"queueUndo">, scope: JobScope): Promise<PageJobResult<JobOf<"queueUndo">>> {
    const route = routes.undo
    const { listId, setVideoId } = job
    let last: QueuePanel | undefined
    const present = () => last?.listId === listId && last.entries.some(entry => entry.setVideoId === setVideoId)
    const settled = await observe(scope, confirmChecks, confirmWindow, () => {
      last = panel(route)
      return present()
    })
    if (!scope.active || disposed) return { ok: false, reason: "unconfirmed" }
    if (!settled) return last ? { ok: false, reason: "failed" } : unavailable
    let noisy = false
    const stopActions = listen(scope, route, detail => {
      if (isQueueToast(detail)) noisy = true
    })
    const owned = new Set<() => void>()
    try {
      for (let round = 0; round < 2; round++) {
        const removal = await send(queueRemoveEdit(listId, setVideoId), scope, route)
        const blocked = notSent(removal, route)
        if (blocked || removal.kind !== "sent") return round === 0 ? (blocked ?? unavailable) : { ok: false, reason: "failed" }
        owned.add(removal.stop)
        await within(removal.settled, scope, removalAnswer)
        const answered = removal.outcome()
        if (answered?.kind === "answer" && answered.parsed.noisy) noisy = true
        const refusal = rejected(answered)
        if (refusal) refused(refusal, route)
        else if (answered?.kind !== "answer") uncertain(answered, route)
        removal.stop()
        if (!scope.active || disposed) return { ok: false, reason: "unconfirmed" }
        const refresh = await send(queueRefresh(listId), scope, route)
        if (refresh.kind === "not-sent") notice(refresh.cause === "missing" ? "missing" : "threw", route)
        if (refresh.kind === "sent") owned.add(refresh.stop)
        let gone = false
        await observe(scope, confirmChecks, confirmWindow, () => {
          last = panel(route)
          gone = last?.listId === listId && !present()
          return gone
        })
        if (refresh.kind === "sent") refresh.stop()
        if (!scope.active || disposed) return { ok: false, reason: "unconfirmed" }
        if (gone) {
          if (noisy) notice("quiet-route-noisy", route)
          return { ok: true, data: null, route: route.id }
        }
        if (!present()) return { ok: false, reason: "unconfirmed" }
      }
      return { ok: false, reason: "failed" }
    } finally {
      for (const stop of owned) stop()
      stopActions()
    }
  }

  /** Puts an end-screen video right after the playing entry and plays it, so the rest of the queue keeps its order. */
  async function playNext(job: JobOf<"queuePlayNext">, scope: JobScope): Promise<PageJobResult<JobOf<"queuePlayNext">>> {
    const route = routes.next
    const before = panel(route)
    // Only a failure before the first edit is unavailable, since the tab then leaves the click to YouTube.
    if (!before || before.current === undefined || before.entries.some(entry => entry.videoId === job.videoId)) return unavailable
    const { listId, current } = before
    const owned = new Set<() => void>()
    try {
      const added = await send(queueAddEdit(listId, job.videoId), scope, route)
      const blocked = notSent(added, route)
      if (blocked || added.kind !== "sent") return blocked ?? unavailable
      owned.add(added.stop)
      await within(added.settled, scope, addWindow)
      const answer = added.outcome()
      const refusal = rejected(answer)
      if (refusal) {
        refused(refusal, route)
        return refusal
      }
      const entry = answer?.kind === "answer" && answer.parsed.status === "STATUS_SUCCEEDED" && answer.parsed.videoId === job.videoId ? answer.parsed.setVideoId : undefined
      if (!entry) {
        uncertain(answer, route)
        return unconfirmed
      }
      const moved = await send(queueMoveAfter(listId, entry, current), scope, route)
      if (moved.kind !== "sent") {
        notSent(moved, route)
        return unconfirmed
      }
      owned.add(moved.stop)
      await within(moved.settled, scope, confirmWindow)
      const moveAnswer = moved.outcome()
      const moveRefusal = rejected(moveAnswer)
      if (moveRefusal) refused(moveRefusal, route)
      else uncertain(moveAnswer, route)
      if (moveAnswer?.kind !== "answer" || moveRefusal) return unconfirmed
      // YouTube refreshes its queue after an add on its own, but not after a move.
      const refresh = await send(queueRefresh(listId), scope, route)
      if (refresh.kind === "not-sent") notice(refresh.cause === "missing" ? "missing" : "threw", route)
      if (refresh.kind === "sent") owned.add(refresh.stop)
      let command: Record<string, unknown> | undefined
      await observe(scope, addChecks, addWindow, () => {
        const now = panel(route)
        if (now?.listId !== listId) return false
        const playing = current === null ? -1 : now.entries.findIndex(item => item.setVideoId === current)
        if ((current !== null && playing < 0) || now.entries[playing + 1]?.setVideoId !== entry) return false
        command = parseQueueRowCommand(port.panel(), listId, entry)
        return command !== undefined
      })
      if (!command || !scope.active || disposed) return unconfirmed
      const played = await send({ endpoint: command }, scope, route)
      if (played.kind !== "sent") {
        notSent(played, route)
        return unconfirmed
      }
      played.stop()
      return { ok: true, data: { played: true }, route: route.id }
    } finally {
      for (const stop of owned) stop()
    }
  }

  async function addList(job: JobOf<"queueAddList">, scope: JobScope): Promise<PageJobResult<JobOf<"queueAddList">>> {
    const route = routes.list
    const before = panel(route)
    const known = new Set(before?.entries.map(entry => entry.setVideoId))
    const wanted = new Map<VideoId, number>()
    for (const id of job.videoIds) wanted.set(id, (wanted.get(id) ?? 0) + 1)
    const sent = await send(queueList(job.videoIds, before ? "existing" : "miniplayer"), scope, route)
    try {
      const blocked = notSent(sent, route)
      if (blocked || sent.kind !== "sent") return blocked ?? unavailable
      let failure: JobFailure | undefined
      let count = 0
      await observe(scope, listChecks, scope.remaining(), () => {
        failure = rejected(sent.outcome())
        if (failure) return true
        const after = panel(route)
        if (!after || (before && after.listId !== before.listId)) return false
        const found = new Map<VideoId, number>()
        for (const entry of after.entries) if (!known.has(entry.setVideoId)) found.set(entry.videoId, (found.get(entry.videoId) ?? 0) + 1)
        let matched = 0
        for (const [id, times] of wanted) matched += Math.min(times, found.get(id) ?? 0)
        count = matched
        return count === job.videoIds.length
      })
      if (failure) {
        refused(failure, route)
        return failure
      }
      if (!scope.active || disposed) return { ok: false, reason: "unconfirmed" }
      if (count < job.videoIds.length) uncertain(sent.outcome() ?? undefined, route)
      return { ok: true, data: { confirmed: count === job.videoIds.length, count }, route: route.id }
    } finally {
      if (sent.kind === "sent") sent.stop()
    }
  }

  function menu(job: JobOf<"openCardMenu">, target: Element | undefined): Promise<PageJobResult<JobOf<"openCardMenu">>> {
    const route = routes.menu
    if (disposed || !target || !connected(target)) return Promise.resolve(unavailable)
    let raw: unknown
    try {
      raw = options.card(target)
    } catch {
      notice("item-unrecognised", route)
      return Promise.resolve(unavailable)
    }
    const shown = parseTargetVideo(raw)
    if (!shown) notice("item-unrecognised", route, raw)
    if (shown?.videoId !== job.videoId) return Promise.resolve(unavailable)
    return new Promise(resolve => {
      let active = true
      let stopTimer = () => {}
      let stopActions = () => {}
      const finish = (result: PageJobResult<JobOf<"openCardMenu">>) => {
        if (!active) return
        active = false
        menus.delete(close)
        stopTimer()
        const stop = stopActions
        stopActions = () => {}
        try {
          stop()
        } catch {}
        resolve(result)
      }
      const close = () => finish(unavailable)
      menus.add(close)
      const opened = () => {
        if (active) finish({ ok: true, data: null, route: route.id })
      }
      try {
        stopActions = port.onMenu(target, job.at, opened)
      } catch {
        notice("threw", route)
        finish(unavailable)
        return
      }
      let outcome: unknown
      try {
        outcome = port.openMenu(target)
      } catch {
        notice("threw", route)
        finish(unavailable)
        return
      }
      if (!active) return
      if (outcome !== "clicked") {
        notice("item-unrecognised", route)
        finish(unavailable)
        return
      }
      stopTimer = clock.after(menuWindow, () => finish({ ok: false, reason: "unconfirmed" }))
    })
  }
  function connected(target: Element): boolean {
    try {
      return port.connected(target)
    } catch {
      return false
    }
  }
  return {
    add,
    edit,
    undo,
    playNext,
    addList,
    menu,
    dispose() {
      if (disposed) return
      disposed = true
      for (const proof of proofs.values()) proof.stop()
      for (const close of [...menus]) close()
    }
  }
}
