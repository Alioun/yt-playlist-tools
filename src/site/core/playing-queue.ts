import { queueCheckpoints } from "./queue-checkpoints"
import type { TabView } from "../../shared/contracts/tab-view"
import type { ExtLink } from "./extlink"
import type { BuildId, JobOf } from "../../shared/contracts"
import { queueRequestContract, queueTargetContract, type QueueRequests, type QueueTargets, type QueueRequest, type QueueResult } from "../../shared/contracts/queue-routing"
import type { VideoId } from "../../shared/model"
import type { Deadline } from "../../shared/rpc/rpc"
import { createRpc, createRpcCaller, queue } from "$core"
import type { ExtLinkRuntime } from "./extlink"
import type { PageLink } from "./page-link"
import type { Scope } from "./scope"

export type QueueClient = {
  request(request: QueueRequest): Promise<QueueResult>
  source(token: string, valid: () => boolean): () => void
  watch?: (video: VideoId, local: boolean, anchor: Element) => void
}

export function createQueueClient<S>(
  runtime: ExtLinkRuntime<S>,
  build: BuildId,
  page: PageLink,
  root: Scope,
  deadline: Deadline,
  enabled: () => boolean,
  capture?: { doc: Document; link: ExtLink<TabView> }
): QueueClient {
  if (!queue) throw Error("The queue client requires YouTube")
  const document = crypto.randomUUID()
  // The worker can stop between a lost reply and another click. Keep the guard with this document.
  const unconfirmed = new Set<string>()
  const sources = new Map<string, () => boolean>()
  const rpc = createRpc<QueueTargets, S>(runtime.transport, { build, deadline, contract: queueTargetContract(queue) })
  const caller = createRpcCaller<QueueRequests>(runtime.transport, { build, deadline, contract: queueRequestContract(queue) })
  const references = new Map<string, string>()
  type Change = QueueRequests["tab.queueActivity"]["payload"]
  let sending = false,
    pending: Change | undefined
  async function flush() {
    sending = true
    try {
      while (pending) {
        const change = pending
        pending = undefined
        if (capture?.link.view?.queueGrant === change.grant) await caller.call("tab.queueActivity", change)
      }
    } finally {
      sending = false
    }
  }
  function activity(kind: Change["kind"]) {
    const grant = capture?.link.view?.queueGrant
    if (!grant) return
    // The document can unload before a pending checkpoint returns.
    if (kind === "exit") {
      void caller.call("tab.queueActivity", { document, grant, kind })
      return
    }
    if (pending?.grant === grant && kind === "position") return
    pending = { document, grant, kind }
    if (!sending) void flush()
  }
  if (capture) root.add(queueCheckpoints(capture.doc, capture.link, activity))
  const stop = rpc.handle({
    authenticate({ sender }) {
      const id = runtime.identity()
      return id !== undefined && runtime.senderId(sender) === id ? { kind: "accepted", context: null } : { kind: "rejected" }
    },
    handlers: {
      async "bg.queueProbe"({ source, checkpoint }) {
        const grant = capture?.link.view?.queueGrant
        const valid = () =>
          checkpoint
            ? !!grant && capture?.link.view?.queueGrant === grant && page.state.kind === "ready" && capture.link.view.acct === page.state.snapshot.acct && source === null
            : enabled() && (source === null || sources.get(source)?.() === true)
        if (!valid() || page.state.kind !== "ready") return null
        const acct = page.state.snapshot.acct
        const answer = await page.run<JobOf<"playingQueue">>({ job: { kind: "playingQueue", operation: { kind: "inspect", ...(checkpoint ? { checkpoint } : {}) } } })
        if (!valid() || page.state.kind !== "ready" || page.state.snapshot.acct !== acct || !answer.ok || answer.data.kind !== "view") return null
        if (checkpoint && answer.data.ending) {
          const ref = references.get(JSON.stringify([acct, answer.data.ending.listId]))
          return { document, acct, view: answer.data, ...(ref ? { ref } : {}), grant }
        }
        if (checkpoint && answer.data.queue) {
          const key = JSON.stringify([acct, answer.data.queue.listId])
          const ref = references.get(key) ?? crypto.randomUUID()
          references.set(key, ref)
          return { document, acct, view: answer.data, ref, grant }
        }
        return { document, acct, view: answer.data, ...(checkpoint ? { grant } : {}) }
      },
      async "bg.queueEdit"(request) {
        if (request.document !== document || !enabled() || page.state.kind !== "ready") return { kind: "changed" }
        const edit = request.edit
        const key = JSON.stringify([edit.kind === "create" ? edit.player : edit.listId, edit.videoId])
        if (edit.kind !== "undo") {
          if (unconfirmed.has(key) && !request.retry && !edit.allow) return { kind: "uncertain" }
          unconfirmed.add(key)
        }
        const answer = await page.run<JobOf<"playingQueue">>({ job: { kind: "playingQueue", operation: edit } })
        if (edit.kind !== "undo" && (answer.ok || answer.reason !== "unconfirmed")) unconfirmed.delete(key)
        if (answer.ok && (answer.data.kind === "added" || answer.data.kind === "removed" || answer.data.kind === "observed")) activity("edit")
        if (answer.ok) return answer.data.kind === "view" ? { kind: "uncertain" } : answer.data
        return { kind: answer.reason === "unconfirmed" ? "uncertain" : answer.reason === "failed" ? "refused" : "changed" }
      }
    }
  })
  root.add(() => {
    pending = undefined
    references.clear()
    sources.clear()
    unconfirmed.clear()
    stop()
    rpc.dispose()
    caller.dispose()
  })
  return {
    source(token, valid) {
      sources.set(token, valid)
      return () => {
        sources.delete(token)
      }
    },
    async request(request) {
      const response = await caller.call("tab.playingQueue", request)
      return response.kind === "answered" ? response.result : { kind: "uncertain", present: false }
    }
  }
}
