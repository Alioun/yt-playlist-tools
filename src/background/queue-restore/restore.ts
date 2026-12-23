import { isQueueCopy, sameCopy, type QueueCopy } from "../../shared/contracts/queue-copy"
import type { Platform } from "../../shared/platform"
import { createQueueSaves, type QueueContext, type QueueStorage, type SavedQueue } from "./saves"

type Target = { context: QueueContext; tab: number; document: string; revision: string; player: "watch" | "miniplayer" }
/** The probe binds a match to the local queue reference. A video ID or tab ID alone yields waiting. */
export type QueueProbe =
  | { kind: "waiting" | "changed" }
  | { kind: "absent"; container: string; private: boolean }
  | ({ kind: "ready" } & Target)
  | ({ kind: "existing"; copy: QueueCopy; paused: boolean } & Target)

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
  inspect(ref: string, container: string, signal: AbortSignal, expected: Readonly<SavedQueue>): Promise<QueueProbe>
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

type Rebuild = (attempt: {
  probe: QueueProbe
  row: SavedQueue
  copy: QueueCopy
  saves: ReturnType<typeof createQueueSaves>
  ports: QueuePorts
  signal: AbortSignal
  current(): boolean
  existing(found: Extract<QueueProbe, { kind: "existing" }>, row: SavedQueue): Promise<Result>
  wait(revision: number, tab: number): "waiting"
}) => Promise<Result>

/** Bind the write path only in a browser with a proven paused player. */
export function pausedPlayer(capability: PausedCapability): Rebuild {
  return async ({ probe, row, copy, saves, ports, signal, current, existing, wait }) => {
    if (capability.browser !== ports.browser) return "unsupported"
    const { container, ref } = row
    const inspect = () => ports.inspect(ref, container, signal, row)
    const known = () => ports.context(container) !== undefined
    if (probe.kind === "absent") {
      if (row.status === "opening" || row.status === "building") return "unconfirmed"
      if (probe.private !== false || probe.container !== container) return "stopped"
      const opening = await saves.mark(row, "opening", signal)
      if (!opening || !current()) return "stopped"
      row = opening
      const again = await inspect()
      if (again.kind === "existing") return existing(again, row)
      if (!current() || again.kind !== "absent" || again.private !== false || again.container !== container || (known() && !saves.verified(row))) return "stopped"
      const tab = await capability.openNeutral({ container, active: false }, signal)
      if (!current()) return "stopped"
      probe = await inspect()
      if (probe.kind === "waiting") return wait(row.revision, tab)
      if (!("tab" in probe) || probe.tab !== tab) return "stopped"
    }
    if (!current() || !saves.verified(row)) return "stopped"
    if (probe.kind === "existing") return existing(probe, row)
    if (row.status === "building") return "unconfirmed"
    if (probe.kind !== "ready" || !matchesContext(probe.context, row)) return "stopped"
    if (capability.player !== probe.player) return "unsupported"
    const building = await saves.mark(row, "building", signal)
    if (!building || !current()) return "stopped"
    row = building
    const destination = await inspect()
    if (destination.kind === "existing" && sameDocument(probe, destination)) return existing(destination, row)
    if (!current() || !saves.verified(row) || destination.kind !== "ready" || !matchesContext(destination.context, row) || !sameDocument(probe, destination) || probe.revision !== destination.revision)
      return "stopped"
    await capability.restorePaused(destination, structuredClone(copy), signal)
    if (!current() || !saves.verified(row)) return "stopped"
    const after = await inspect()
    return after.kind === "existing" && sameDocument(destination, after) ? existing(after, row) : "unconfirmed"
  }
}

export function createQueueRestoration(ports: QueuePorts) {
  const saves = createQueueSaves(ports)
  let busy = false,
    started = false
  let pending: { ref: string; revision: number; signal: AbortSignal; tab?: number } | undefined

  async function run(kind: "startup" | "manual" | "arrival", request?: Request): Promise<Result> {
    if (busy) return "busy"
    const waiting = pending
    if (kind === "arrival" && (!waiting || waiting.signal.aborted)) return "skipped"
    if (kind === "startup" && started) return "skipped"
    busy = true
    pending = undefined
    const signal = saves.signal()
    try {
      if (kind === "startup") started = true
      if (!ports.allowed() || signal.aborted) return "stopped"
      const selected = await saves.select(request?.ref ?? (kind === "arrival" ? waiting?.ref : undefined))
      if (!selected) return "skipped"
      if (kind === "startup") {
        if ((await ports.session.get(startupKey))[startupKey] !== undefined) return "skipped"
        if (signal.aborted || !ports.allowed()) return "stopped"
        await ports.session.set({ [startupKey]: true })
      }
      if (kind === "arrival" && selected.revision !== waiting?.revision) return "stopped"
      if (request && (!saves.verified(selected) || !matchesContext(request.context, selected) || request.revision !== selected.revision)) return "stopped"
      const copy = selected.copy
      if (!copy || (selected.status === "stale" && !request?.acceptStale) || (selected.status === "manual" && !request)) return "choice"
      const { ref, container } = selected
      const current = () => !signal.aborted && ports.allowed() && saves.fresh(selected)
      const known = () => ports.context(container) !== undefined
      if (!current() || (known() && !saves.verified(selected))) return "stopped"
      async function existing(found: Extract<QueueProbe, { kind: "existing" }>, row: SavedQueue): Promise<Result> {
        if (!current() || !saves.verified(row) || !matchesContext(found.context, row) || !found.paused || !isQueueCopy(found.copy) || !sameCopy(found.copy, copy)) return "unconfirmed"
        if ((row.status === "building" || row.status === "opening") && !(await saves.mark(row, "current", signal))) return "stopped"
        return current() && saves.verified(row) ? "restored" : "stopped"
      }
      const probe = await ports.inspect(ref, container, signal, selected)
      if (!current()) return "stopped"
      if (probe.kind === "waiting") {
        pending = { ref, revision: selected.revision, signal, tab: waiting?.tab }
        return "waiting"
      }
      if (kind === "arrival" && waiting?.tab !== undefined && (!("tab" in probe) || probe.tab !== waiting.tab)) return "stopped"
      if (probe.kind === "existing") return await existing(probe, selected)
      if (probe.kind === "changed") return "stopped"
      if (!ports.rebuild) return "unsupported"
      return await ports.rebuild({
        probe,
        row: selected,
        copy,
        saves,
        ports,
        signal,
        current,
        existing,
        wait(revision, tab) {
          pending = { ref, revision, signal, tab }
          return "waiting"
        }
      })
    } catch {
      return "unconfirmed"
    } finally {
      busy = false
    }
  }
  const { enable, signedOut, track, forget, list, disable, removeAccount, stop, drain } = saves
  return {
    preferences: saves.preferences,
    reconcile: saves.reconcile,
    enable,
    signedOut,
    track,
    forget,
    list,
    disable,
    removeAccount,
    stop,
    drain,
    startup: () => run("startup"),
    nativeReady: () => run("arrival"),
    manual: (context: QueueContext, ref: string, revision: number, acceptStale = false) => run("manual", { context, ref, revision, acceptStale })
  }
}
