import type { JobOf } from "../../shared/contracts"
import type { PageJobResult } from "../../shared/contracts/page"
import type { SiteGateway } from "../jobs-gateway"
import { readWatches } from "../read-port"
import { field, parseChannel, parseTargetVideo } from "../read-parsers"
import { wwwRoutes } from "../routes/www"
import type { PageUiRoute, RequestRoute } from "./port"
import { readOwnedPlaylists } from "./owned"
import { needsAccount } from "./requests"
import { playingQueueView, queueEnding, queueIdentity, standaloneWatch } from "./playing-queue"
import { createWwwQueue } from "./www-queue"
import type { WwwQueuePort } from "./www-queue"

type QueueJobId = "playingQueue" | "queueAdd" | "queueUndo" | "queuePlayNext" | "queueAddList" | "openCardMenu"
const queueJobs: readonly QueueJobId[] = ["playingQueue", "queueAdd", "queueUndo", "queuePlayNext", "queueAddList", "openCardMenu"]

function commandRoute(job: QueueJobId): RequestRoute | undefined {
  return wwwRoutes[job].find((route): route is RequestRoute => route.kind === "request" && route.via === "command")
}
function queueRoutes() {
  const add = commandRoute("queueAdd"),
    undo = commandRoute("queueUndo"),
    next = commandRoute("queuePlayNext"),
    list = commandRoute("queueAddList")
  const menu = wwwRoutes.openCardMenu.find((route): route is PageUiRoute => route.kind === "page-ui")
  return add && undo && next && list && menu ? { add, undo, next, list, menu } : undefined
}

/** YouTube: a pointed card's video, the playing video's channel, and the queue and card menu on its page port. */
export function wwwGateway(port?: WwwQueuePort): SiteGateway {
  return {
    id: "www",
    table: wwwRoutes,
    paged: port !== undefined,
    owned: readOwnedPlaylists,
    jobs({ reads, clock, lanes, guard, rejects, signal }) {
      const routes = queueRoutes()
      const identity = queueIdentity(reads)
      const standalone = () => (identity.valid() ? standaloneWatch(reads, port?.panel(), port?.watchToken?.()) : undefined)
      const queue =
        port && routes
          ? createWwwQueue({
              port,
              standalone,
              playing: () => (identity.valid() ? playingQueueView(reads, port.panel()) : null),
              clock,
              routes,
              card: target => reads.page.read("targetData", target),
              check: () => guard.check(false),
              rejects,
              notice(kind, route, raw) {
                signal(kind, route, queueJobs.find(id => wwwRoutes[id].some(entry => entry.id === route.id)) ?? "queueAdd", raw)
              }
            })
          : undefined
      async function queueJob(job: JobOf<QueueJobId>, target: Element | undefined, budget: number | undefined): Promise<PageJobResult> {
        if (!queue) return { ok: false, reason: "unavailable" }
        const blocked = guard.check(needsAccount(job))
        if (blocked) return blocked
        switch (job.kind) {
          case "playingQueue": {
            const route = wwwRoutes.playingQueue[0]
            if (!route) return { ok: false, reason: "unavailable" }
            const operation = job.operation
            if (operation.kind === "inspect") {
              const session = await identity.session()
              if (!identity.valid()) return { ok: false, reason: "unavailable" }
              const panels = port?.panel()
              const reread = () => port?.panel()
              const view = playingQueueView(reads, panels, operation.checkpoint ? reread : undefined)
              const ending = operation.checkpoint && !view ? queueEnding(reads, panels, reread) : undefined
              const watch = !operation.checkpoint && !view && session ? standalone() : undefined
              if (!identity.valid()) return { ok: false, reason: "unavailable" }
              return { ok: true, data: { kind: "view", queue: view, session, ...(ending ? { ending } : {}), ...(watch ? { standalone: watch } : {}) }, route: route.id }
            }
            // Cross-tab requests already waited in the background. Never park a stale source check behind a local edit.
            if (lanes.busy("app-state")) return { ok: false, reason: "unavailable" }
            return lanes.run("app-state", scope => queue.edit(operation, route, scope), budget)
          }
          case "openCardMenu":
            return queue.menu(job, target)
          case "queueAdd": {
            const add = queue.add(job, target)
            return typeof add === "function" ? lanes.run("app-state", add, budget) : add
          }
          case "queueUndo":
            return lanes.run("app-state", scope => queue.undo(job, scope), budget)
          case "queuePlayNext":
            return lanes.run("app-state", scope => queue.playNext(job, scope), budget)
          case "queueAddList":
            return lanes.run("app-state", scope => queue.addList(job, scope), budget)
        }
      }
      return {
        read(job, target) {
          switch (job.kind) {
            case "videoInfo": {
              if (!target) return undefined
              const raw = reads.read("targetData", "videoInfo", target)
              return reads.parsed(readWatches.targetData, raw, "videoInfo", () => parseTargetVideo(raw))
            }
            case "channelOf": {
              const { nav, raw, source } = reads.current("channelOf")
              const playerId = field(raw, "videoData", "video_id")
              const currentId = playerId ?? (nav && nav.navigation.kind !== "other" ? nav.navigation.videoId : undefined)
              if (currentId !== job.videoId || !reads.agrees(nav, currentId)) return undefined
              return parseChannel(nav?.response, job.videoId) ?? reads.parsed(readWatches[source], raw, "channelOf", () => parseChannel(field(raw, "response"), job.videoId))
            }
            case "itemInfo":
              return undefined
          }
        },
        run: (job, target, budget) => (isQueueJob(job) ? queueJob(job, target, budget) : undefined),
        present: () => undefined,
        dispose() {
          queue?.dispose()
        }
      }
    }
  }
}

function isQueueJob(job: { kind: string }): job is JobOf<QueueJobId> {
  return (queueJobs as readonly string[]).includes(job.kind)
}
