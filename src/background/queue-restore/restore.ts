import { isQueueCopy, sameCopy, type QueueCopy } from "../../shared/contracts/queue-copy"
import type { Platform } from "../../shared/platform"
import { createQueueSaves, type QueueContext, type QueueStorage, type SavedQueue } from "./saves"

type Target = { context: QueueContext; tab: number; document: string; revision: string; player: "watch" | "miniplayer" }
/** The probe binds a match to the local queue reference. A video ID or tab ID alone yields waiting. */
export type QueueProbe =
  | { kind: "waiting" | "changed" }
  | { kind: "absent"; container: string; private: boolean }
  | ({ kind: "ready" } & Target)
  | ({ kind: "existing"; copy: QueueCopy; paused: boolean; window?: number } & Target)

/** Supply only after proving no playback during creation, selection and seeking on this browser and player. */
export type PausedCapability = {
  browser: Platform["browser"]
  player: Target["player"]
  openNeutral(request: { container: string; active: false }, signal: AbortSignal): Promise<number>
  /** The receiver checks the bound document and untouched player revision before applying one batch. */
  restorePaused(target: Target, copy: QueueCopy, signal: AbortSignal): Promise<void>
}
export type QueuePorts = QueueStorage & {
  browser: Platform["browser"]
  rebuild?: Rebuild
  inspect(expected: Readonly<SavedQueue>, signal: AbortSignal, canSeek?: () => boolean): Promise<QueueProbe>
}
type Request = { ref: string; revision: number; context: QueueContext; acceptStale: boolean }
type Result = "skipped" | "waiting" | "busy" | "choice" | "unsupported" | "stopped" | "unconfirmed" | "restored"
const startupKey = "queueRestore.startup"
function matchesContext(context: QueueContext, q: SavedQueue) {
  return context.private === false && context.acct === q.acct && context.container === q.container
}
function sameDocument(a: Target, b: Target) {
  return a.tab === b.tab && a.document === b.document && a.player === b.player
}

type Rebuild = (
  ports: QueuePorts,
  saves: ReturnType<typeof createQueueSaves>,
  probe: QueueProbe,
  row: SavedQueue,
  signal: AbortSignal,
  wait: (revision: number, tab: number) => "waiting"
) => Promise<Result>
function matches(found: Extract<QueueProbe, { kind: "existing" }>, row: SavedQueue) {
  return matchesContext(found.context, row) && found.paused && isQueueCopy(found.copy) && sameCopy(found.copy, row.copy)
}

/** Bind the write path only in a browser with a proven paused player. */
export function pausedPlayer(capability: PausedCapability): Rebuild {
  return async (ports, saves, probe, row, signal, wait) => {
    const current = () => !signal.aborted && ports.allowed() && saves.fresh(row)
    const mark = (status: SavedQueue["status"]) =>
      saves.withBook(async (book, write) => {
        const saved = book?.queues.find(q => q.ref === row.ref)
        if (!book || !saved || !current() || saved.revision !== row.revision || saved.acct !== row.acct || saved.container !== row.container) return
        saved.status = status
        saved.revision++
        await write(book)
        return saved
      })
    async function existing(found: Extract<QueueProbe, { kind: "existing" }>): Promise<Result> {
      if (!current() || !saves.verified(row) || !matches(found, row)) return "unconfirmed"
      if ((row.status === "building" || row.status === "opening") && !(await mark("current"))) return "stopped"
      return current() && saves.verified(row) ? "restored" : "stopped"
    }
    if (probe.kind === "existing") return existing(probe)
    const copy = row.copy
    if (!copy) return "stopped"
    if (capability.browser !== ports.browser) return "unsupported"
    const { container } = row
    const inspect = () => ports.inspect(row, signal)
    const known = () => ports.context(container) !== undefined
    if (probe.kind === "absent") {
      if (row.status === "opening" || row.status === "building") return "unconfirmed"
      if (probe.private !== false || probe.container !== container) return "stopped"
      const opening = await mark("opening")
      if (!opening || !current()) return "stopped"
      row = opening
      const again = await inspect()
      if (again.kind === "existing") return existing(again)
      if (!current() || again.kind !== "absent" || again.private !== false || again.container !== container || (known() && !saves.verified(row))) return "stopped"
      const tab = await capability.openNeutral({ container, active: false }, signal)
      if (!current()) return "stopped"
      probe = await inspect()
      if (probe.kind === "waiting") return wait(row.revision, tab)
      if (!("tab" in probe) || probe.tab !== tab) return "stopped"
    }
    if (!current() || !saves.verified(row)) return "stopped"
    if (probe.kind === "existing") return existing(probe)
    if (row.status === "building") return "unconfirmed"
    if (probe.kind !== "ready" || !matchesContext(probe.context, row)) return "stopped"
    if (capability.player !== probe.player) return "unsupported"
    const building = await mark("building")
    if (!building || !current()) return "stopped"
    row = building
    const destination = await inspect()
    if (destination.kind === "existing" && sameDocument(probe, destination)) return existing(destination)
    if (!current() || !saves.verified(row) || destination.kind !== "ready" || !matchesContext(destination.context, row) || !sameDocument(probe, destination) || probe.revision !== destination.revision)
      return "stopped"
    await capability.restorePaused(destination, structuredClone(copy), signal)
    if (!current() || !saves.verified(row)) return "stopped"
    const after = await inspect()
    return after.kind === "existing" && sameDocument(destination, after) ? existing(after) : "unconfirmed"
  }
}

export function createQueueRestoration(ports: QueuePorts) {
  const saves = createQueueSaves(ports)
  const { signal: attempt, verified, fresh, select, rebind, withBook: _withBook, ...commands } = saves
  let busy = false,
    started = false
  let pending: { ref: string; revision: number; signal: AbortSignal; tab?: number; automatic?: boolean } | undefined

  async function run(kind: "startup" | "manual" | "arrival", request?: Request): Promise<Result> {
    if (busy) return "busy"
    const waiting = kind === "arrival" ? pending : undefined
    if (kind === "arrival" && (!waiting || waiting.signal.aborted)) return "skipped"
    const startup = kind === "startup"
    if (startup && started) return "skipped"
    busy = true
    pending = undefined
    const signal = attempt()
    try {
      if (startup) started = true
      if (!ports.allowed() || signal.aborted) return "stopped"
      const selected = await select(request?.ref ?? waiting?.ref)
      if (!selected) return "skipped"
      if (startup) {
        if ((await ports.session.get(startupKey))[startupKey] !== undefined) return "skipped"
        if (signal.aborted || !ports.allowed()) return "stopped"
        await ports.session.set({ [startupKey]: true })
      }
      if (waiting && selected.revision !== waiting.revision) return "stopped"
      if (request && (!verified(selected) || !matchesContext(request.context, selected) || request.revision !== selected.revision)) return "stopped"
      const copy = selected.copy
      if (!copy || (selected.status === "stale" && !request?.acceptStale) || (selected.status === "manual" && !request)) return "choice"
      const { ref, container } = selected
      const current = () => !signal.aborted && ports.allowed() && fresh(selected)
      if (!current() || (ports.context(container) && !verified(selected))) return "stopped"
      const automatic = startup || waiting?.automatic
      const canSeek = () => current() && verified(selected)
      const probe = await ports.inspect(selected, signal, automatic && selected.status === "current" ? canSeek : undefined)
      if (!current()) return "stopped"
      if (probe.kind === "waiting") {
        pending = { ref, revision: selected.revision, signal, tab: waiting?.tab, automatic }
        return "waiting"
      }
      if (waiting?.tab !== undefined && (!("tab" in probe) || probe.tab !== waiting.tab)) return "stopped"
      if (probe.kind === "changed") return "stopped"
      if (ports.rebuild)
        return await ports.rebuild(ports, saves, probe, selected, signal, (revision, tab) => {
          pending = { ref, revision, signal, tab }
          return "waiting"
        })
      if (probe.kind !== "existing") return "unsupported"
      if (!verified(selected) || !matches(probe, selected)) return "unconfirmed"
      if (automatic && probe.window !== undefined) {
        await rebind(selected, { tab: probe.tab, window: probe.window, document: probe.document }, signal)
        if (!canSeek()) return "stopped"
      }
      return "restored"
    } catch {
      return "unconfirmed"
    } finally {
      busy = false
    }
  }
  return {
    ...commands,
    startup: () => run("startup"),
    nativeReady: () => run("arrival"),
    manual: (context: QueueContext, ref: string, revision: number, acceptStale = false) => run("manual", { context, ref, revision, acceptStale })
  }
}
