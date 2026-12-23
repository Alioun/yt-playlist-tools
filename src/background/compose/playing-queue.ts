import { queueContainer } from "../adapters/queue-container"
import { queueRequests, queueReplies, type QueueRequest, type QueueRequests, type QueueTargets, type QueuePopup, type QueuePopupRequest } from "../../shared/contracts/queue-routing"
import type { VideoId } from "../../shared/model"
import type { Requester } from "../tabs/ports"
import type { BuildId } from "../../shared/contracts"
import { siteBundles } from "../../shared/features/registration"
import { createRpc, createRpcCaller } from "../../shared/rpc/rpc"
import { createPlayingQueue, type QueueSource } from "../playing-queue"
import type { NativeBrowser } from "../adapters/browser"
import { authenticateTab, runtimeTransport, tabTarget, timerDeadline, type RuntimePort } from "../adapters/runtime"
import type { NativeSender, SenderOriginPorts } from "../adapters/sender-origin"
import type { Actions } from "./actions"

type Native = Pick<NativeBrowser, "tabs" | "permissions"> & SenderOriginPorts & { runtime: RuntimePort }
type Tab = { incognito: boolean; discarded?: boolean; status?: string; url?: string; frozen?: boolean }
export function sameQueueContext(browser: "firefox" | "chrome", source: Tab, target: Tab) {
  if (typeof source.incognito !== "boolean" || target.incognito !== source.incognito) return false
  if (target.discarded || target.frozen || target.status === "unloaded" || !target.url?.startsWith("https://www.youtube.com/")) return false
  if (browser === "chrome") return true
  const scope = queueContainer(source)
  return !!scope && scope === queueContainer(target)
}

/** The notification carries no page, player or account details. A private action only uses the source tab's badge. */
export async function notifyQueueLink(native: Pick<NativeBrowser, "permissions" | "notifications" | "runtime">, source: QueueSource, message: string) {
  if (source.incognito) return false
  try {
    if (!(await native.permissions.contains({ permissions: ["notifications"] }))) return false
    const id = await native.notifications.create({ type: "basic", title: "Perchling", iconUrl: native.runtime.getURL("/brand/icon-48.png"), message })
    return !!id
  } catch {
    return false
  }
}

export function composePlayingQueue(
  native: Native,
  browser: "firefox" | "chrome",
  build: BuildId,
  actions: Pick<Actions, "settings">,
  activity?: (id: number, event: QueueRequests["tab.queueActivity"]["payload"]) => Promise<boolean>
) {
  const match = siteBundles.www.match
  let disposed = false
  async function current(id: number) {
    const tab = await native.tabs.get(id)
    const window = await native.windows.get(tab.windowId)
    return tab.id === id && window.id === tab.windowId && window.incognito === tab.incognito ? tab : null
  }
  async function checked(source: QueueSource) {
    const settings = await actions.settings(source.incognito)
    if (!settings?.queueButton.on || !(await native.permissions.contains({ origins: [match] }))) return null
    if (source.external && (!settings.queueButton.links || !(await native.permissions.contains({ permissions: ["contextMenus"] })))) return null
    const tab = await current(source.tabId)
    if (!tab) return null
    if (source.external) return !disposed && !tab.url?.startsWith("https://www.youtube.com/") && tab.incognito === source.incognito && !tab.discarded && !tab.frozen ? tab : null
    return !disposed && tab.incognito === source.incognito && sameQueueContext(browser, tab, tab) ? tab : null
  }
  async function ask<K extends keyof QueueTargets>(source: QueueSource, id: number, kind: K, payload: QueueTargets[K]["payload"]) {
    const [from, to] = await Promise.all([checked(source), current(id)])
    if (disposed || !from || !to || !sameQueueContext(browser, from, to)) return null
    const caller = createRpcCaller<QueueTargets>(tabTarget(native.tabs, id), { build, contract: queueReplies, deadline: timerDeadline })
    try {
      return await caller.call(kind, payload)
    } finally {
      caller.dispose()
    }
  }
  const queue = createPlayingQueue({
    after: timerDeadline,
    async candidates(source) {
      const from = await checked(source)
      if (!from) return []
      const tabs = await native.tabs.query({ url: match, discarded: false })
      return tabs.flatMap(tab => (tab.id !== undefined && sameQueueContext(browser, from, tab) ? [{ tabId: tab.id, windowId: tab.windowId, tab: tab.index + 1 }] : []))
    },
    async probe(source, id, token) {
      const answer = await ask(source, id, "bg.queueProbe", { source: token })
      return answer?.kind === "answered" ? answer.result : null
    },
    async edit(source, id, document, edit, retry = false) {
      const answer = await ask(source, id, "bg.queueEdit", { document, edit, retry })
      return !answer ? { kind: "changed" } : answer.kind === "answered" ? answer.result : { kind: "uncertain" }
    }
  })
  const rpc = createRpc<QueueRequests, NativeSender>(runtimeTransport(native.runtime), { build, deadline: timerDeadline, contract: queueRequests })
  const stop = rpc.handle({
    authenticate: authenticateTab(native),
    handlers: {
      "tab.queueActivity": (event, tab) => (tab.site === "www" && !tab.origin.incognito && activity ? activity(tab.origin.tabId, event) : false),
      "tab.playingQueue": (request, tab) => (tab.site === "www" ? queue.request(tab.origin, request) : { kind: "changed" })
    }
  })
  function linkStep(source: QueueSource, request: QueueRequest) {
    const step = { token: crypto.randomUUID(), result: queue.request(source, request), pending: true }
    void step.result.then(({ kind }) => {
      step.pending = kind === "accounts" || kind === "choose" || kind === "confirm" || kind === "uncertain"
    })
    return step
  }
  type Item = { source: QueueSource; videoId: VideoId; token: string; step: ReturnType<typeof linkStep>; stop(): void }
  const links = new Map<number, Item>()
  return {
    async link(source: QueueSource, videoId: VideoId) {
      const context = { ...source, external: true } as const
      if (!(await checked(context))) return null
      const held = links.get(source.tabId)
      if (held?.source.incognito === source.incognito && held.videoId === videoId && held.step.pending) return held.step.result
      held?.stop()
      const token = crypto.randomUUID()
      const step = linkStep(context, { token, videoId, action: "start" })
      const expire = timerDeadline(60_000, () => links.delete(source.tabId))
      links.set(source.tabId, { source: context, videoId, token, step, stop: expire })
      return step.result
    },
    async popup(req: Requester, payload: QueuePopupRequest): Promise<QueuePopup | null> {
      const id = req.activeTabId
      if (id === null) return null
      const item = links.get(id)
      if (!item || item.source.incognito !== req.incognito || (await checked(item.source))?.windowId !== req.windowId) return null
      const answer = payload.answer
      if (answer) {
        if (item.step.token !== answer.token || links.get(id) !== item) return null
        item.step = linkStep(item.source, { token: item.token, videoId: item.videoId, action: answer.action })
        if (answer.action === "cancel") {
          item.stop()
          links.delete(id)
          return null
        }
      }
      const step = item.step
      const previous = await step.result
      const result = previous.kind === "accounts" || previous.kind === "choose" ? await queue.popupChoices(item.source, item.videoId, item.token) : previous
      const tab = await checked(item.source)
      if (tab?.windowId !== req.windowId || links.get(id) !== item || item.step !== step) return null
      if (result.kind === "changed") {
        item.stop()
        links.delete(id)
      }
      return { token: step.token, result }
    },
    dispose() {
      disposed = true
      for (const item of links.values()) item.stop()
      links.clear()
      stop()
      rpc.dispose()
      queue.dispose()
    }
  }
}
