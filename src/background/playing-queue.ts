import { queueRisk, type QueueEdit, type QueueRisk, type QueueView, type Standalone } from "../shared/contracts/playing-queue"
import type { QueueAction, QueueProbe, QueueReply, QueueRequest, QueueResult } from "../shared/contracts/queue-routing"
import type { VideoId } from "../shared/model"

export type QueueSource = { tabId: number; incognito: boolean; external?: true }
export type QueueTab = { tabId: number; windowId: number; tab: number }
export interface QueuePorts {
  candidates(source: QueueSource): Promise<QueueTab[]>
  probe(source: QueueSource, tabId: number, token: string | null): Promise<QueueProbe | null>
  edit(source: QueueSource, tabId: number, document: string, edit: QueueEdit, retry?: boolean): Promise<QueueReply>
  after(ms: number, expire: () => void): () => void
}

type Destination = QueueTab & { document: string; playing: boolean; title: string } & (Standalone | { listId: QueueView["listId"] })
type Origin = QueueSource & { token: string; videoId: VideoId; proof: QueueProbe }
type Group = { origin: Origin; targets: Destination[] }
type Pending =
  | { kind: "accounts"; groups: Group[]; silent: boolean }
  | { kind: "choose"; targets: Destination[] }
  | { kind: "confirm"; target: Destination; risk: QueueRisk }
  | { kind: "check"; target: Destination }
  | { kind: "undo"; target: Destination; entry: Extract<QueueEdit, { kind: "undo" }> }
const changed = { kind: "changed" } as const
const uncertain = { kind: "uncertain", present: false } as const

export function sameViewer(a: QueueProbe, b: QueueProbe) {
  return a.acct === null ? b.acct === null && a.view.session !== null && a.view.session === b.view.session : a.acct === b.acct && a.view.session === null && b.view.session === null
}

export function createPlayingQueue(ports: QueuePorts) {
  const running = new Map<string, Promise<QueueResult>>()
  const pending = new Map<string, { origin: Origin; step: Pending; result: QueueResult; stop(): void }>()
  const edits = new Map<string, Promise<QueueResult>>()
  const unresolved = new Map<string, () => void>()
  let disposed = false
  const keyOf = (source: QueueSource, video: VideoId) => JSON.stringify([source.incognito, source.tabId, !!source.external, video])

  function hold(origin: Origin, step: Pending, result: QueueResult): QueueResult {
    if (disposed) return changed
    const key = keyOf(origin, origin.videoId)
    const stop = ports.after(60_000, () => pending.delete(key))
    pending.set(key, { origin, step, result, stop })
    return result
  }

  async function fresh(origin: Origin, target: Destination): Promise<QueueView | Standalone | null> {
    const [source, player] = await Promise.all([origin.external ? origin.proof : ports.probe(origin, origin.tabId, origin.token), ports.probe(origin, target.tabId, null)])
    if (disposed || !source || source.document !== origin.proof.document || !sameViewer(source, origin.proof)) return null
    if (!player || player.document !== target.document || !sameViewer(player, source)) return null
    if (target.listId === null) {
      const watch = player.view.standalone
      return watch?.player === target.player && watch.videoId === target.videoId ? watch : null
    }
    return player.view.queue?.listId === target.listId ? player.view.queue : null
  }

  async function apply(origin: Origin, target: Destination, action: QueueRisk | "check" | "retry" | Extract<QueueEdit, { kind: "undo" }> | null): Promise<QueueResult> {
    const { videoId } = origin
    const queue = await fresh(origin, target)
    const key = JSON.stringify([origin.incognito, target.document, target.listId ?? target.player, videoId])
    if (typeof action === "object" && action) {
      if (!queue?.listId || !queue.complete || queue.current === action.setVideoId || !queue.entries.some(e => e.setVideoId === action.setVideoId && e.videoId === videoId))
        return { kind: "undo-failed" }
      const result = await ports.edit(origin, target.tabId, target.document, action)
      return result.kind === "removed" ? result : { kind: "undo-failed" }
    }
    function check(view: QueueView | Standalone | null) {
      const present = !!view?.listId && view.entries.some(e => e.videoId === videoId)
      return hold(origin, { kind: "check", target }, { kind: "uncertain", present })
    }
    if (action === "check") return check(queue)
    if (!queue || target.playing !== queue.playing) return changed
    const prompt = (risk: QueueRisk) => hold(origin, { kind: "confirm", target, risk }, { kind: "confirm", risk })
    const risk = queue.listId === null ? (queue.videoId === videoId ? "now" : null) : queueRisk(queue, videoId)
    if (risk && risk !== action) return prompt(risk)
    if (unresolved.has(key) && action === null) return check(queue)
    const edit: QueueEdit =
      queue.listId === null
        ? { kind: "create", player: queue.player, current: queue.videoId, videoId, allow: action === "now" ? action : null }
        : { kind: "append", listId: queue.listId, playing: queue.playing, videoId, allow: action === "retry" ? null : action }
    const reply = await ports.edit(origin, target.tabId, target.document, edit, action === "retry").catch(() => uncertain)
    unresolved.get(key)?.()
    if (reply.kind === "uncertain" && !disposed) {
      unresolved.set(
        key,
        ports.after(60_000, () => unresolved.delete(key))
      )
      return check(await fresh(origin, target).catch(() => null))
    }
    unresolved.delete(key)
    if (reply.kind === "confirm") return prompt(reply.risk)
    if (reply.kind === "observed" && queue.listId === null) {
      const created = { ...target, listId: reply.listId }
      return hold(origin, { kind: "check", target: created }, { kind: "uncertain", present: true })
    }
    if (queue.listId === null) return reply.kind === "refused" || reply.kind === "changed" ? { kind: reply.kind } : uncertain
    if (reply.kind !== "added") return reply.kind === "refused" ? { kind: "refused" } : changed
    const result = { kind: "added", undo: reply.undo } as const
    if (!reply.undo) return result
    const entry = { kind: "undo", listId: queue.listId, videoId, setVideoId: reply.setVideoId } as const
    return hold(origin, { kind: "undo", target, entry }, result)
  }

  function send(origin: Origin, target: Destination, action: Parameters<typeof apply>[2]) {
    const key = JSON.stringify([origin.incognito, target.listId ?? target.player])
    const work = (edits.get(key) ?? Promise.resolve()).catch(() => {}).then(() => apply(origin, target, action))
    edits.set(key, work)
    return work.finally(() => {
      if (edits.get(key) === work) edits.delete(key)
    })
  }

  async function discover(source: QueueSource, request: QueueRequest): Promise<QueueResult> {
    const proof = source.external ? null : await ports.probe(source, source.tabId, request.token)
    if (!source.external && (!proof || !sameViewer(proof, proof))) return changed
    const tabs = await ports.candidates(source)
    const answers = await Promise.all(
      tabs.map(async tab => ({
        tab,
        player: tab.tabId === source.tabId ? proof : await ports.probe(source, tab.tabId, null).catch(() => null)
      }))
    )
    if (disposed) return changed
    const silent = answers.some(a => !a.player)
    const groups: Group[] = []
    for (const { tab, player } of answers) {
      if (!player || !sameViewer(proof ?? player, player)) continue
      const destination = player.view.queue ?? player.view.standalone
      if (!destination) continue
      const viewer = proof ?? player
      let group = groups.find(g => sameViewer(g.origin.proof, viewer))
      if (!group) {
        const origin: Origin = { ...source, proof: { ...viewer, view: { kind: "view", session: viewer.view.session, queue: null } }, videoId: request.videoId, token: request.token }
        group = { origin, targets: [] }
        groups.push(group)
      }
      const { listId, playing, title, videoId } = destination
      group.targets.push({ ...tab, document: player.document, ...(listId === null ? destination : { listId, playing }), title: title || videoId })
    }
    const first = groups[0]
    if (!first) return { kind: silent ? "silent" : "none" }
    if (groups.length > 1) return hold(first.origin, { kind: "accounts", groups, silent }, { kind: "accounts", accounts: groups.map(g => g.origin.proof.acct) })
    return select(first, silent, request.action === "scan")
  }

  async function select({ origin, targets: eligible }: Group, silent: boolean, readOnly = false): Promise<QueueResult> {
    const playing = eligible.filter(t => t.listId !== null && t.playing)
    const targets = playing.length ? playing : eligible
    if (!targets.length) return { kind: silent ? "silent" : "none" }
    if (!readOnly && !silent && targets.length === 1 && targets[0]?.playing) return send(origin, targets[0], null)
    const choices = targets.map(({ windowId, tab, playing, title }) => ({ windowId, tab, playing, title }))
    return hold(origin, { kind: "choose", targets }, { kind: "choose", silent, choices })
  }

  function resume(origin: Origin, step: Pending, action: QueueAction): Promise<QueueResult> {
    if (step.kind === "accounts" && typeof action === "number") {
      const group = step.groups[action]
      if (group) return select(group, step.silent)
    }
    if (step.kind === "choose" && typeof action === "number") {
      const chosen = step.targets[action]
      if (chosen) return send(origin, chosen, null)
    }
    if (step.kind === "confirm" && action === "again") return send(origin, step.target, step.risk)
    if (step.kind === "undo" && action === "undo") return send(origin, step.target, step.entry)
    if (step.kind === "check" && action === "again") return send(origin, step.target, "retry")
    if (step.kind === "check" && action === "check") return send(origin, step.target, "check")
    return Promise.resolve(changed)
  }

  return {
    /** A popup can reopen long after the click. Verify the viewers again before exposing names or titles. */
    async popupChoices(source: QueueSource, videoId: VideoId, token: string): Promise<QueueResult> {
      const key = keyOf(source, videoId)
      const held = pending.get(key)
      if (!held || held.origin.token !== token) return changed
      const { step, origin } = held
      if (step.kind !== "accounts" && step.kind !== "choose") return changed
      const groups = step.kind === "accounts" ? step.groups : [{ origin, targets: step.targets }]
      const updated = await Promise.all(
        groups.flatMap(group =>
          group.targets.map(async target => {
            const queue = await fresh(group.origin, target).catch(() => null)
            if (!queue || queue.playing !== target.playing) return null
            return { title: queue.title || queue.videoId, windowId: target.windowId, tab: target.tab, playing: queue.playing }
          })
        )
      )
      if (pending.get(key) !== held || updated.some(choice => !choice)) return changed
      if (step.kind === "accounts") return held.result
      return { kind: "choose", silent: held.result.kind === "choose" && held.result.silent, choices: updated.filter(choice => choice !== null) }
    },
    request(source: QueueSource, request: QueueRequest): Promise<QueueResult> {
      if (disposed) return Promise.resolve(changed)
      const key = keyOf(source, request.videoId)
      const busy = running.get(key)
      if (busy) return busy
      const previous = pending.get(key)
      if (previous && previous.origin.token !== request.token && request.action !== "start") return Promise.resolve(changed)
      if (previous && request.action === "start" && previous.origin.token === request.token) return Promise.resolve(previous.result)
      previous?.stop()
      pending.delete(key)
      const task =
        request.action === "start" || (request.action === "scan" && !previous)
          ? discover(source, request)
          : previous
            ? resume(previous.origin, previous.step, request.action)
            : Promise.resolve(changed)
      const result = task.catch(() => changed).finally(() => running.delete(key))
      running.set(key, result)
      return result
    },
    dispose() {
      disposed = true
      for (const step of pending.values()) step.stop()
      pending.clear()
      for (const stop of unresolved.values()) stop()
      unresolved.clear()
    }
  }
}
