import { queueContainer } from "../adapters/queue-container"
import { sameCopy } from "../../shared/contracts/queue-copy"
import { queueReplies, type QueueActivity, type QueueTargets } from "../../shared/contracts/queue-routing"
import type { RecoveryRequest, RecoveryView } from "../../shared/contracts/queue-recovery"
import { siteBundles } from "../../shared/features/registration"
import { createRpcCaller } from "../../shared/rpc/rpc"
import { tabTarget, timerDeadline } from "../adapters/runtime"
import type { Requester } from "../tabs/ports"
import { mountQueueRestoration, type QueueMount } from "./compose"
import { localReference, type QueueContext } from "./saves"
import { tabClosures } from "./lifecycle"

export const mountLiveQueues: QueueMount = (native, platform, consented) => {
  const identities = new Map<string, QueueContext>()
  const www = siteBundles.www.match
  const allowed = async () => consented() && (await native.permissions.contains({ origins: [www] }))
  function container(tab: { incognito: boolean; url?: string }) {
    if (tab.incognito !== false || !tab.url?.startsWith("https://www.youtube.com/")) return
    if (platform.browser === "chrome") return "default"
    const id = queueContainer(tab)
    if (id && /^firefox-(default|container-[0-9]+)$/.test(id)) return id
    return
  }
  async function current(id: number) {
    const tab = await native.tabs.get(id)
    const scope = container(tab)
    if (!scope || tab.id !== id || tab.discarded || tab.frozen || tab.status !== "complete") return
    const win = await native.windows.get(tab.windowId)
    if (win.id !== tab.windowId || win.incognito !== false) return
    return { scope, tab }
  }
  const callerFor = (id: number) => createRpcCaller<QueueTargets>(tabTarget(native.tabs, id), { build: platform.build, contract: queueReplies, deadline: timerDeadline })
  async function probe(id: number, prepare = false) {
    const before = await current(id)
    if (!before || !(await allowed())) return
    const answer = await callerFor(id).call("bg.queueProbe", { source: null, checkpoint: true, ...(prepare ? { prepare: true } : {}) })
    if (answer.kind !== "answered" || !answer.result) return
    const { document, acct, view, grant } = answer.result
    const prefs = await queues.preferences()
    if (!prefs || grant !== prefs.grant || (acct === null && !prefs.signedOut)) return
    if (acct === null ? !view.session : view.session !== null) return
    const context: QueueContext = { acct: acct ?? "signed-out", container: before.scope, private: false }
    const list = view.queue?.listId ?? view.ending?.listId
    const ref: string | undefined = list && (await localReference(prefs.salt, context.acct, context.container, list))
    const after = await current(id)
    if (!after || after.scope !== before.scope || after.tab.windowId !== before.tab.windowId || after.tab.url !== before.tab.url || !(await allowed())) return
    identities.set(after.scope, context)
    return { context, document, ref, queue: view.queue, ending: view.ending, tab: after.tab, ticket: answer.result.ticket, session: view.session }
  }
  const queues: ReturnType<QueueMount> = mountQueueRestoration({
    context: scope => identities.get(scope),
    async inspect(expected, signal, canSeek) {
      const { ref, container: scope, copy: saved } = expected
      const tabs = (await native.tabs.query({ url: www })).filter(tab => container(tab) === scope)
      // A late browser restore can still supply the original tab. Never open a replacement here.
      if (!tabs.length) return { kind: "waiting" }
      let waiting = false
      let candidate: Reading | undefined
      for (const tab of tabs) {
        if (signal.aborted) return { kind: "changed" }
        const live = tab.id === undefined || tab.discarded || tab.frozen || tab.status !== "complete" ? undefined : await probe(tab.id).catch(() => undefined)
        if (!live) {
          waiting = true
          continue
        }
        if (live.context.acct !== expected.acct) return { kind: "changed" }
        if (live.ref !== ref) continue
        if (candidate || !live.queue?.checkpoint || live.queue.playing || !sameCopy(live.queue.checkpoint, saved, !!canSeek)) return { kind: "changed" }
        candidate = live
      }
      if (candidate && !waiting && candidate.tab.id !== undefined) {
        const tab = candidate.tab.id
        const before = candidate.queue
        const seconds = saved?.current?.seconds
        const seek = before?.checkpoint?.current?.seconds !== seconds
        const identity = (live: Reading) => JSON.stringify([live.document, live.ref, live.session, live.queue?.entries, live.tab.url, live.tab.windowId])
        const initial = identity(candidate)
        let live = await probe(tab, seek)
        if (!live || identity(live) !== initial || JSON.stringify(live.queue) !== JSON.stringify(before)) return { kind: "changed" }
        if (seek) {
          const { ticket } = live
          if (!ticket || !seconds || !before?.vod || !canSeek?.()) return { kind: "changed" }
          const caller = callerFor(tab)
          const cancel = () => void caller.call("bg.queueSeek", { ticket, seconds: null })
          signal.addEventListener("abort", cancel)
          try {
            const answer = await caller.call("bg.queueSeek", { ticket, seconds })
            if (answer.kind !== "answered" || !answer.result || !canSeek()) return { kind: "changed" }
          } finally {
            signal.removeEventListener("abort", cancel)
          }
          live = await probe(tab)
          if (!live || identity(live) !== initial || !live.queue?.vod || live.queue.playing) return { kind: "changed" }
        }
        const copy = live.queue?.checkpoint
        if (!copy) return { kind: "changed" }
        return { kind: "existing", tab, player: "watch", document: live.document, revision: ref, context: live.context, paused: true, copy }
      }
      return waiting ? { kind: "waiting" } : { kind: "absent", container: scope, private: false }
    }
  })(native, platform, consented)

  type Reading = NonNullable<Awaited<ReturnType<typeof probe>>>
  async function capture(live: Reading, kind: QueueActivity["kind"], grant: string, explicit = false) {
    const { queue, ref, context, tab, document, ending } = live
    if (!ref || tab.id === undefined || (!queue && !ending)) return "blocked"
    const observer = await queues.track(context, ref, explicit, grant, { tab: tab.id, window: tab.windowId, document })
    if (!observer) return "blocked"
    if (ending) {
      await observer.close(ending.kind)
      return "closed"
    }
    if (!queue || queue.checkpoint === undefined || (kind === "view" && !queue.playing)) return "blocked"
    return observer.capture({ kind: kind === "exit" ? "position" : kind, copy: queue.checkpoint })
  }
  async function activity(id: number, event: QueueActivity) {
    try {
      await queues.ready
      if (event.grant !== (await queues.preferences())?.grant) return false
      try {
        const live = await probe(id)
        if (!live || live.document !== event.document) return false
        if (event.kind === "position" && live.queue && !live.queue.playing && (await queues.nativeReady()) === "restored") return false
        const outcome = await capture(live, event.kind, event.grant)
        return outcome === "saved" || outcome === "closed"
      } finally {
        if (event.kind === "exit") await queues.reconcile(() => tabClosures(native, { tab: id, document: event.document }))
      }
    } catch {
      return false
    }
  }
  async function ui(req: Requester, request: RecoveryRequest, settings: boolean): Promise<RecoveryView | null> {
    if (req.incognito || !consented()) return null
    await queues.ready
    if ("value" in request) {
      if (!settings || (request.value && !(await allowed()))) return null
      if (request.action === "enable") {
        if (request.value) {
          if (!(await queues.enable())) return null
        } else await queues.disable()
      } else await queues.signedOut(request.value)
    }
    const prefs = await queues.preferences()
    const result: RecoveryView = { enabled: !!prefs, signedOut: prefs?.signedOut ?? false, saveRef: null, verified: false, rows: [], status: "ready" }
    if (settings || !prefs || req.activeTabId === null) return result
    const tabId = req.activeTabId
    const active = async () => {
      const live = await probe(tabId).catch(() => undefined)
      return live?.tab.active && live.tab.windowId === req.windowId ? live : undefined
    }
    const live = await active()
    await queues.reconcile(() => tabClosures(native))
    if (!live) return result
    const { context } = live
    if (request.action === "save") {
      if (live.ref !== request.ref || !live.queue?.checkpoint) return null
      const outcome = await capture(live, "edit", prefs.grant, true)
      result.status = outcome === "saved" ? "saved" : outcome === "stale" ? "partial" : "unavailable"
    } else if ("revision" in request) {
      const saved = (await queues.list(context)).find(q => q.ref === request.ref && (request.action === "forget" || q.revision === request.revision))
      if (!saved) return null
      if (request.action === "forget") await queues.forget(context, saved.ref)
      else {
        const older = request.action === "check-older"
        if (older && (saved.status !== "stale" || !saved.copy)) return null
        const outcome = await queues.manual(context, saved.ref, saved.revision, older)
        result.status = outcome === "restored" || outcome === "waiting" ? outcome : outcome === "choice" ? "partial" : "unsupported"
      }
    }
    const rows = await queues.list(context)
    const check = await active()
    if (!check || check.document !== live.document || check.context.acct !== context.acct || check.context.container !== context.container || prefs.grant !== (await queues.preferences())?.grant)
      return null
    result.verified = true
    result.saveRef = check.queue?.checkpoint ? (check.ref ?? null) : null
    result.rows = rows.sort((a, b) => b.saved - a.saved).map(({ ref, revision, saved, copy, status }) => ({ ref, revision, saved, copy, stale: status === "stale" }))
    return result
  }
  async function nativeReady() {
    await queues.ready
    await queues.reconcile(() => tabClosures(native)).catch(() => {})
    return queues.nativeReady()
  }
  return { ...queues, activity, ui, nativeReady }
}
