import type { ItemInfo, JobOf } from "../../shared/contracts"
import type { PageJobResult } from "../../shared/contracts/page"
import type { SiteGateway } from "../jobs-gateway"
import { readWatches } from "../read-port"
import { field, parseItem } from "../read-parsers"
import { musicRoutes } from "../routes/music"
import type { JobScope } from "./lanes"
import { createMusicLibrary } from "./music-library"
import { createMusicContext, createMusicQueue } from "./music-queue"
import type { MusicPagePort } from "./music-queue"
import { createMusicQueueEdits } from "./music-queue-edit"
import { handlerWatches, musicHandlers } from "./port"
import { needsAccount } from "./requests"

type MusicJobId = "queueInsert" | "queueRemove" | "queueRemoveIds" | "queueMove" | "queueReinsert" | "like" | "library" | "navigate"
const musicJobs: readonly MusicJobId[] = ["queueInsert", "queueRemove", "queueRemoveIds", "queueMove", "queueReinsert", "like", "library", "navigate"]

/** YouTube Music: a pointed row's item, and the queue edits, like, library and navigation on its page port. */
export function musicGateway(port?: MusicPagePort): SiteGateway {
  return {
    id: "music",
    table: musicRoutes,
    paged: port !== undefined,
    jobs({ reads, clock, lanes, guard, signal }) {
      function appState(): unknown {
        try {
          return port?.state()
        } catch {
          return undefined
        }
      }
      function item(target: Element | undefined): ItemInfo | undefined {
        if (!target) return undefined
        const raw = reads.read("targetData", "itemInfo", target)
        const contextRaw = reads.read("targetContext", "itemInfo", target)
        const inAutomix = reads.parsed(readWatches.targetContext, contextRaw, "itemInfo", () => {
          const value = field(contextRaw, "inAutomix")
          return typeof value === "boolean" ? value : undefined
        })
        if (inAutomix === undefined) return undefined
        return reads.parsed(
          readWatches.targetData,
          raw,
          "itemInfo",
          () => parseItem(raw, inAutomix, appState()),
          result => result.incompleteQueue
        )?.info
      }
      const music = port ? createMusicJobs(port) : undefined
      function createMusicJobs(port: MusicPagePort) {
        const context = createMusicContext({
          port,
          page: reads.page,
          clock,
          table: musicRoutes,
          casting: () => reads.casting(),
          notice(kind, route, raw) {
            signal(kind, route, musicJobs.find(id => musicRoutes[id].some(entry => entry.id === route.id)) ?? "queueInsert", raw)
          }
        })
        return {
          ...createMusicQueue(context),
          ...createMusicQueueEdits(context),
          ...createMusicLibrary(context, { item, raw: target => reads.read("targetData", "library", target), location: () => reads.read("location") })
        }
      }
      async function musicJob(job: JobOf<MusicJobId>, target: Element | undefined, budget: number | undefined): Promise<PageJobResult> {
        if (!music) return { ok: false, reason: "unavailable" }
        const blocked = guard.check(needsAccount(job))
        if (blocked) return blocked
        return lanes.run(
          "app-state",
          async (scope): Promise<PageJobResult> => {
            const result = await musicStep(music, job, target, scope)
            return guard.check(needsAccount(job)) ?? result
          },
          budget
        )
      }
      function musicStep(jobs: NonNullable<typeof music>, job: JobOf<MusicJobId>, target: Element | undefined, scope: JobScope): Promise<PageJobResult> {
        switch (job.kind) {
          case "queueInsert":
            return jobs.insert(job, scope)
          case "queueRemove":
            return jobs.remove(job, scope)
          case "queueRemoveIds":
            return jobs.removeIds(job, scope)
          case "queueMove":
            return jobs.move(job, scope)
          case "queueReinsert":
            return jobs.reinsert(job, scope)
          case "like":
            return jobs.like(job, scope)
          case "library":
            return jobs.library(job, target, scope)
          case "navigate":
            return jobs.navigate(job, scope)
        }
      }
      return {
        read: (job, target) => (job.kind === "itemInfo" ? item(target) : undefined),
        run: (job, target, budget) => (isMusicJob(job) ? musicJob(job, target, budget) : undefined),
        present(id) {
          const handler = musicHandlers.find(name => handlerWatches[name] === id)
          if (!handler) return undefined
          try {
            return port?.has(handler) === true
          } catch {
            return false
          }
        },
        dispose() {}
      }
    }
  }
}

function isMusicJob(job: { kind: string }): job is JobOf<MusicJobId> {
  return (musicJobs as readonly string[]).includes(job.kind)
}
