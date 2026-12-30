import type { ItemInfo, JobFailure, JobOf, LibraryEndpoint } from "../../shared/contracts"
import type { PageJobResult } from "../../shared/contracts/page"
import { field, libraryToggled, queueRenderer } from "../read-parsers"
import type { JobScope } from "./lanes"
import { failed, unavailable } from "./music-queue"
import type { HandlerRoute } from "./port"
import type { MusicContext } from "./music-queue"

export function createMusicLibrary(ctx: MusicContext, options: { item(target: Element): ItemInfo | undefined; raw(target: Element): unknown; location(): unknown }) {
  async function like(job: JobOf<"like">, scope: JobScope): Promise<PageJobResult<JobOf<"like">>> {
    const route = ctx.handlers("like")[0]
    if (!route || !ctx.present(route)) return unavailable
    if (!ctx.fire(route, () => ctx.port.service(job.endpoint))) return unavailable
    return (await likeFailure(route, job.endpoint, "videos", scope)) ?? { ok: true, data: null, route: route.id }
  }

  /** Waits for YouTube Music's like state to show the new status. Answers a failure, or nothing once it stands. */
  async function likeFailure(route: HandlerRoute, endpoint: unknown, kind: "videos" | "playlists", scope: JobScope): Promise<JobFailure | undefined> {
    const status = field(endpoint, "likeEndpoint", "status"),
      id = field(endpoint, "likeEndpoint", "target", kind === "videos" ? "videoId" : "playlistId")
    if (typeof status !== "string" || typeof id !== "string") {
      ctx.notice("cannot-measure", route)
      return undefined
    }
    let readable = false
    const confirmed = await ctx.until(
      scope,
      () => {
        const value = field(ctx.state(route), "likeStatus", kind, id)
        readable ||= value !== undefined
        return value === status
      },
      false
    )
    if (confirmed) return undefined
    if (!scope.active) return { ok: false, reason: "unconfirmed" }
    if (!readable) {
      ctx.notice("cannot-measure", route)
      return undefined
    }
    ctx.notice("no-effect", route)
    return failed
  }

  function inLibraryAfter(endpoint: LibraryEndpoint, target: Element | undefined): boolean | undefined {
    const status = field(endpoint, "likeEndpoint", "status")
    if (status !== undefined) return status === "LIKE" ? true : status === "INDIFFERENT" ? false : undefined
    const slot = target ? options.item(target)?.endpoints.library : undefined
    return slot && JSON.stringify(slot.endpoint) === JSON.stringify(endpoint) ? !slot.inLibrary : undefined
  }
  async function library(job: JobOf<"library">, target: Element | undefined, scope: JobScope): Promise<PageJobResult<JobOf<"library">>> {
    const route = ctx.handlers("library")[0]
    if (!route || !ctx.present(route)) return unavailable
    const inLibrary = inLibraryAfter(job.endpoint, target)
    const toggled = target ? libraryToggled(options.raw(target), job.endpoint) : undefined
    if (inLibrary === undefined || !ctx.fire(route, () => ctx.port.service(job.endpoint))) return unavailable
    if (field(job.endpoint, "likeEndpoint") !== undefined) {
      const failure = await likeFailure(route, job.endpoint, "playlists", scope)
      if (failure) return failure
    }
    // YouTube Music's ⋮ writes this state itself and the endpoint doesn't, so without it the row keeps offering the old action.
    if (toggled) ctx.fire(route, () => ctx.port.dispatch({ type: "SET_FEEDBACK_TOGGLE_STATE", payload: toggled }))
    return { ok: true, data: { inLibrary }, route: route.id }
  }

  async function navigate(job: JobOf<"navigate">, scope: JobScope): Promise<PageJobResult<JobOf<"navigate">>> {
    const route = ctx.handlers("navigate")[0]
    if (!route || !ctx.present(route)) return unavailable
    const mix = Object.hasOwn(job.endpoint, "watchEndpoint") || Object.hasOwn(job.endpoint, "watchPlaylistEndpoint")
    if (mix && ctx.casting()) return unavailable
    const where = () => {
      let queue: unknown
      try {
        queue = ctx.port.items()
      } catch {}
      const ids = Array.isArray(queue) ? queue.map(item => String(field(queueRenderer(item), "navigationEndpoint", "watchEndpoint", "index"))) : []
      return JSON.stringify([options.location(), ids])
    }
    const before = where()
    if (!ctx.fire(route, () => ctx.port.navigate(job.endpoint))) return unavailable
    const changed = await ctx.until(scope, () => where() !== before, false)
    if (changed) return { ok: true, data: { navigated: true }, route: route.id }
    if (!scope.active) return { ok: false, reason: "unconfirmed" }
    ctx.notice("no-effect", route)
    return failed
  }
  return { like, library, navigate }
}
