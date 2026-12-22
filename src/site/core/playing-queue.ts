import type { BuildId, JobOf } from "../../shared/contracts"
import { queueRequests, queueTargets, type QueueRequests, type QueueTargets, type QueueRequest, type QueueResult } from "../../shared/contracts/queue-routing"
import type { VideoId } from "../../shared/model"
import { createRpc, createRpcCaller, type Deadline } from "../../shared/rpc/rpc"
import type { ExtLinkRuntime } from "./extlink"
import type { PageLink } from "./page-link"
import type { Scope } from "./scope"

export type QueueClient = {
  request(request: QueueRequest): Promise<QueueResult>
  source(token: string, valid: () => boolean): () => void
  watch?: (video: VideoId, local: boolean, anchor: Element) => void
}

export function createQueueClient<S>(runtime: ExtLinkRuntime<S>, build: BuildId, page: PageLink, root: Scope, deadline: Deadline, enabled: () => boolean): QueueClient {
  const document = crypto.randomUUID()
  // The worker can stop between a lost reply and another click. Keep the guard with this document.
  const unconfirmed = new Set<string>()
  const sources = new Map<string, () => boolean>()
  const rpc = createRpc<QueueTargets, S>(runtime.transport, { build, deadline, contract: queueTargets })
  const caller = createRpcCaller<QueueRequests>(runtime.transport, { build, deadline, contract: queueRequests })
  const stop = rpc.handle({
    authenticate({ sender }) {
      const id = runtime.identity()
      return id !== undefined && runtime.senderId(sender) === id ? { kind: "accepted", context: null } : { kind: "rejected" }
    },
    handlers: {
      async "bg.queueProbe"({ source }) {
        const valid = () => enabled() && (source === null || sources.get(source)?.() === true)
        if (!valid() || page.state.kind !== "ready") return null
        const acct = page.state.snapshot.acct
        const answer = await page.run<JobOf<"playingQueue">>({ job: { kind: "playingQueue", operation: { kind: "inspect" } } })
        if (!valid() || page.state.kind !== "ready" || page.state.snapshot.acct !== acct || !answer.ok || answer.data.kind !== "view") return null
        return { document, acct, view: answer.data }
      },
      async "bg.queueEdit"(request) {
        if (request.document !== document || !enabled() || page.state.kind !== "ready") return { kind: "changed" }
        const edit = request.edit
        const key = JSON.stringify([edit.listId, edit.videoId])
        if (edit.kind === "append") {
          if (unconfirmed.has(key) && !request.retry && !edit.allow) return { kind: "uncertain" }
          unconfirmed.add(key)
        }
        const answer = await page.run<JobOf<"playingQueue">>({ job: { kind: "playingQueue", operation: edit } })
        if (edit.kind === "append" && (answer.ok || answer.reason !== "unconfirmed")) unconfirmed.delete(key)
        if (answer.ok) return answer.data.kind === "view" ? { kind: "uncertain" } : answer.data
        return { kind: answer.reason === "unconfirmed" ? "uncertain" : answer.reason === "failed" ? "refused" : "changed" }
      }
    }
  })
  root.add(() => { sources.clear(); unconfirmed.clear(); stop(); rpc.dispose(); caller.dispose() })
  return {
    source(token, valid) {
      sources.set(token, valid)
      return () => { sources.delete(token) }
    },
    async request(request) {
      const response = await caller.call("tab.playingQueue", request)
      return response.kind === "answered" ? response.result : { kind: "uncertain", present: false }
    }
  }
}
