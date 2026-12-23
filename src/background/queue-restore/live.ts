import { queueContainer } from "../adapters/queue-container"
import { sameCopy } from "../../shared/contracts/queue-copy"
import { queueTargets, type QueueActivity, type QueueTargets } from "../../shared/contracts/queue-routing"
import type { RecoveryRequest, RecoveryView } from "../../shared/contracts/queue-recovery"
import { siteBundles } from "../../shared/features/registration"
import { createRpcCaller } from "../../shared/rpc/rpc"
import { tabTarget, timerDeadline } from "../adapters/runtime"
import type { Requester } from "../tabs/ports"
import { mountQueueRestoration, type QueueMount } from "./compose"
import type { QueueContext } from "./saves"
import { tabClosures } from "./lifecycle"

// Keep the same local reference across documents without storing YouTube's list ID.
async function queueReference(salt: string, context: QueueContext, list: string) {
  const identity = JSON.stringify([salt, context.acct, context.container, list])
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity))
  // 27 bytes encode to the same 36 characters as a UUID.
  return btoa(String.fromCharCode(...new Uint8Array(digest, 0, 27)))
}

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
  async function probe(id: number) {
    const before = await current(id)
    if (!before || !(await allowed())) return
    const caller = createRpcCaller<QueueTargets>(tabTarget(native.tabs, id), { build: platform.build, contract: queueTargets, deadline: timerDeadline })
    try {
      const answer = await caller.call("bg.queueProbe", { source: null, checkpoint: true })
      if (answer.kind !== "answered" || !answer.result) return
      const { document, acct, view, grant } = answer.result
      const prefs = await queues.preferences()
      if (!prefs || grant !== prefs.grant || (acct === null && !prefs.signedOut)) return
      if (acct === null ? !view.session : view.session !== null) return
      const context: QueueContext = { acct: acct ?? "signed-out", container: before.scope, private: false }
      const list = view.queue?.listId ?? view.ending?.listId
      const ref: string | undefined = list && (await queueReference(prefs.salt, context, list))
      const after = await current(id)
      if (!after || after.scope !== before.scope || after.tab.windowId !== before.tab.windowId || after.tab.url !== before.tab.url || !(await allowed())) return
      identities.set(after.scope, context)
      return { context, document, ref, queue: view.queue, ending: view.ending, tab: after.tab }
    } finally {
      caller.dispose()
    }
  }
  const queues: ReturnType<QueueMount> = mountQueueRestoration({
    context: scope => identities.get(scope),
    async inspect(ref, scope, signal, expected) {
      const tabs = (await native.tabs.query({ url: www })).filter(tab => container(tab) === scope)
      // A late browser restore can still supply the original tab. Never open a replacement here.
      if (!tabs.length) return { kind: "waiting" }
      let waiting = false
      let candidate: Reading | undefined
      for (const tab of tabs) {
        if (signal.aborted) return { kind: "changed" }
        if (tab.id === undefined) continue
        if (tab.discarded || tab.frozen || tab.status !== "complete") {
          waiting = true
          continue
        }
        const live = await probe(tab.id).catch(() => undefined)
        if (!live) {
          waiting = true
          continue
        }
        if (live.context.acct !== expected.acct) return { kind: "changed" }
        if (live.ref !== ref) continue
        if (!live.queue?.complete || !live.queue.checkpoint || live.queue.playing || !sameCopy(live.queue.checkpoint, expected.copy)) return { kind: "changed" }
        if (candidate) return { kind: "changed" }
        candidate = live
      }
      if (candidate && !waiting && candidate.tab.id !== undefined) {
        const live = await probe(candidate.tab.id).catch(() => undefined)
        const copy = live?.queue?.checkpoint
        if (!live || live.document !== candidate.document || live.ref !== candidate.ref || live.context.acct !== expected.acct || !copy || live.queue?.playing || !sameCopy(copy, expected.copy))
          return { kind: "changed" }
        return { kind: "existing", tab: candidate.tab.id, player: "watch", document: live.document, revision: ref, context: live.context, paused: true, copy }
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
    return observer.capture({ kind: kind === "exit" ? "position" : kind, copy: queue.complete ? queue.checkpoint : null })
  }
  async function activity(id: number, event: QueueActivity) {
    try {
      await queues.ready
      const preferences = await queues.preferences()
      if (!preferences || event.grant !== preferences.grant) return false
      try {
        const live = await probe(id)
        if (!live || live.document !== event.document) return false
        if (event.kind === "position" && live.queue && !live.queue.playing) await queues.nativeReady()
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
    if (request.action === "enable" || request.action === "signed-out") {
      if (!settings) return null
      if (request.action === "enable") {
        if (request.value) {
          if (!(await allowed()) || !(await queues.enable())) return null
        } else await queues.disable()
      } else {
        if (request.value && !(await allowed())) return null
        await queues.signedOut(request.value)
      }
    }
    const prefs = await queues.preferences()
    const result: RecoveryView = { enabled: !!prefs, signedOut: prefs?.signedOut ?? false, saveRef: null, verified: false, rows: [], status: "ready" }
    if (settings || !prefs || req.activeTabId === null) return result
    const tabId = req.activeTabId
    const live = await probe(tabId).catch(() => undefined)
    await queues.reconcile(() => tabClosures(native))
    if (!live || !live.tab.active || live.tab.windowId !== req.windowId || (live.context.acct === "signed-out" && !prefs.signedOut)) return result
    const { context } = live
    if (request.action === "save") {
      if (live.ref !== request.ref || !live.queue?.complete || !live.queue.checkpoint) return null
      const outcome = await capture(live, "edit", prefs.grant, true)
      result.status = outcome === "saved" ? "saved" : outcome === "stale" ? "partial" : "unavailable"
    } else if (request.action === "forget" || request.action === "check" || request.action === "check-older") {
      const saved = (await queues.list(context)).find(q => q.ref === request.ref && (request.action === "forget" || q.revision === request.revision))
      if (!saved) return null
      if (request.action === "forget") await queues.forget(context, saved.ref)
      else {
        const older = request.action === "check-older"
        if (older && (saved.status !== "stale" || !saved.copy)) return null
        const outcome = await queues.manual(context, saved.ref, saved.revision, older)
        result.status = outcome === "restored" ? "restored" : outcome === "waiting" ? "waiting" : outcome === "choice" ? "partial" : "unsupported"
      }
    }
    const rows = await queues.list(context)
    const check = await probe(tabId).catch(() => undefined)
    if (
      !check ||
      !check.tab.active ||
      check.tab.windowId !== req.windowId ||
      check.document !== live.document ||
      check.context.acct !== context.acct ||
      check.context.container !== context.container ||
      prefs.grant !== (await queues.preferences())?.grant
    )
      return null
    result.verified = true
    result.saveRef = check.queue?.checkpoint && check.queue.complete ? (check.ref ?? null) : null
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
