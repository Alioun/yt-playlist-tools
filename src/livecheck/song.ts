import type { ItemInfo } from "../shared/contracts"
import { field, parseItem, queueRenderer } from "../page/read-parsers"
import { parseQueueReplay } from "../page/parsers/music-queue"
import type { Song } from "./command"

/**
 * The one song a `music/get_queue` answer describes. Its menu offers Remove from queue although the answer gives the
 * song no place in the queue, and an item with one but not the other is refused, so it gets a place here.
 */
export function songItem(body: unknown, videoId: string): ItemInfo | undefined {
  const items = parseQueueReplay(body)?.items ?? []
  const song = items.length === 1 ? queueRenderer(items[0]) : undefined
  if (typeof song !== "object" || song === null) return undefined
  const watchEndpoint = Object.assign({}, field(song, "navigationEndpoint", "watchEndpoint"), { index: 0 })
  const info = parseItem({ ...song, navigationEndpoint: { watchEndpoint } }, false)?.info
  return field(song, "videoId") === videoId ? info : undefined
}

/** The song's like from a `next` answer, because the queue answer leaves it out. */
export function songLike(body: unknown): Song["like"] | undefined {
  const mutations = field(body, "frameworkUpdates", "entityBatchUpdate", "mutations")
  const found = (Array.isArray(mutations) ? mutations : []).map(entry => field(entry, "payload", "likeStatusEntity", "likeStatus")).filter(status => status !== undefined)
  const [like] = found
  return found.length === 1 && (like === "LIKE" || like === "DISLIKE" || like === "INDIFFERENT") ? like : undefined
}
