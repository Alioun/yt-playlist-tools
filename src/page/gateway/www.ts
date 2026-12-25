import type { JobOf } from "../../shared/contracts"
import type { PageJobResult } from "../../shared/contracts/page"
import type { SiteGateway } from "../jobs-gateway"
import { readWatches } from "../read-port"
import { field, parseChannel, parseTargetVideo } from "../read-parsers"
import { wwwRoutes } from "../routes/www"
import type { PageUiRoute, RequestRoute } from "./port"
import { readOwnedPlaylists } from "./owned"
import { needsAccount } from "./requests"
import { createWwwQueue } from "./www-queue"
import type { WwwQueuePort } from "./www-queue"

type QueueJobId = "queueAdd" | "queueUndo" | "queuePlayNext" | "queueAddList" | "openCardMenu"
const queueJobs: readonly QueueJobId[] = ["queueAdd", "queueUndo", "queuePlayNext", "queueAddList", "openCardMenu"]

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
      const queue =
        port && routes
          ? createWwwQueue({
              port,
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
