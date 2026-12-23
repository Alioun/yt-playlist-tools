import { queueCheckpoints, type EditCheck } from "./queue-checkpoints"
import type { TabView } from "../../shared/contracts/tab-view"
import type { ExtLink } from "./extlink"
import type { BuildId, JobOf, JobResult } from "../../shared/contracts"
import { queueRequestContract, queueTargetContract, type QueueRequests, type QueueTargets, type QueueRequest, type QueueResult } from "../../shared/contracts/queue-routing"
import type { VideoId } from "../../shared/model"
import type { Deadline } from "../../shared/rpc/rpc"
import { coreFor, createRpc, createRpcCaller, queue, pageGlobal } from "$core"
import type { ExtLinkRuntime } from "./extlink"
import type { PageLink } from "./page-link"
import type { Scope } from "./scope"

export type QueueClient = {
  localAdd(videoId: VideoId, target?: Element): Promise<JobResult<JobOf<"queueAdd">>>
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
  type Change = QueueRequests["tab.queueActivity"]["payload"]
  let sending = false,
    pending: { change: Change; check?: EditCheck } | undefined,
    checking: EditCheck | undefined
  async function flush() {
    sending = true
    try {
      while (pending) {
        const { change, check } = pending
        pending = undefined
        checking = check
        if (capture?.link.view?.queueGrant === change.grant) await caller.call("tab.queueActivity", change)
      }
    } finally {
      checking = undefined
      sending = false
    }
  }
  function activity(kind: Change["kind"], check?: EditCheck) {
    const grant = capture?.link.view?.queueGrant
    if (!grant) return
    // The document can unload before a pending checkpoint returns.
    if (kind === "exit") {
      void caller.call("tab.queueActivity", { document, grant, kind })
      return
    }
    if (pending?.change.grant === grant && kind === "position") return
    pending = { change: { document, grant, kind }, check }
    if (!sending) void flush()
  }
  async function probe({ source, checkpoint }: QueueTargets["bg.queueProbe"]["payload"]) {
    const grant = capture?.link.view?.queueGrant
    const valid = () =>
      checkpoint
        ? !!grant && capture?.link.view?.queueGrant === grant && page.state.kind === "ready" && capture.link.view.acct === page.state.snapshot.acct && source === null
        : enabled() && (source === null || sources.get(source)?.() === true)
    if (!valid() || page.state.kind !== "ready") return null
    const acct = page.state.snapshot.acct
    const answer = await page.run<JobOf<"playingQueue">>({ job: { kind: "playingQueue", operation: { kind: "inspect", ...(checkpoint ? { checkpoint } : {}) } } })
    if (!valid() || page.state.kind !== "ready" || page.state.snapshot.acct !== acct || !answer.ok || answer.data.kind !== "view") return null
    return { document, acct, view: answer.data, ...(checkpoint ? { grant } : {}) }
  }
  const items = coreFor("www")?.items
  const inspect = () => probe({ source: null, checkpoint: true })
  const global = pageGlobal()
  if (capture) root.add(queueCheckpoints(capture.doc, capture.link, activity, items && { items, inspect }))
  const stop = rpc.handle({
    authenticate({ sender }) {
      const id = runtime.identity()
      return id !== undefined && runtime.senderId(sender) === id ? { kind: "accepted", context: null } : { kind: "rejected" }
    },
    handlers: {
      async "bg.queueProbe"(request) {
        const check = request.checkpoint && checking
        const result = await probe(request)
        // The worker can wake after navigation or a second queue change.
        if (check && result && !check(result)) return null
        return result && request.prepare && global.queueSeek && !pending && !checking ? global.queueSeek.prepare(result) : result
      },
      "bg.queueSeek"(request) {
        return global.queueSeek?.seek(request, inspect) ?? false
      },
      async "bg.queueEdit"(request) {
        if (request.document !== document || !enabled() || page.state.kind !== "ready") return { kind: "changed" }
        global.queueSeek?.stop()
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
    sources.clear()
    unconfirmed.clear()
    stop()
    rpc.dispose()
    caller.dispose()
  })
  return {
    async localAdd(videoId, target) {
      const before = capture?.link.view
      const answer = await page.run<JobOf<"queueAdd">>({ job: { kind: "queueAdd", videoId } }, target ? { target } : undefined)
      const entry = answer.ok && answer.data.confirmed && answer.data.undo
      if (!entry || !capture || !before?.queueGrant) return answer
      const valid = () => enabled() && capture.link.view?.queueGrant === before.queueGrant && capture.link.view?.acct === before.acct
      const matches: EditCheck = ({ view, acct, grant }) =>
        valid() && acct === before.acct && grant === before.queueGrant && view.queue?.listId === entry.listId && view.queue.entries.some(e => e.setVideoId === entry.setVideoId && e.videoId === videoId)
      // YouTube can acknowledge the entry before the panel refreshes. Recheck once on that update.
      let reported = false
      async function verify() {
        if (!valid()) return
        const result = await inspect()
        if (reported || !result || !matches(result)) return
        reported = true
        stopUpdate()
        expire()
        activity("edit", matches)
      }
      const stopUpdate = root.on<EventTarget, "yt-playlist-data-updated">(capture.doc, "yt-playlist-data-updated", verify, { once: true, capture: true })
      const expire = root.timeout(stopUpdate, 3000)
      void verify()
      return answer
    },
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
