import { sameCopy, type QueueChange } from "../../shared/contracts/queue-copy"
import type { WwwQueuePort } from "../gateway/www-queue"
import { readQueueCopy, type QueueSource } from "../parsers/queue-copy"

/** Bound only after opt-in, to one verified local player and temporary queue. */
export function watchQueue(options: {
  queue: Pick<WwwQueuePort, "panel" | "onPanel">
  video: HTMLVideoElement
  window: Window
  listId: string
  player: QueueSource["player"]
  active(): boolean
  send(change: QueueChange): void
}) {
  const { video, queue, window } = options
  let last: QueueChange | undefined
  let checkpoint: number | undefined
  function save(kind: QueueChange["kind"]) {
    if (!options.active() || video.seeking || (kind === "position" && !last)) return
    const copy = readQueueCopy({ panel: () => queue.panel(), player: options.player }, options.listId) ?? null
    if (!options.active()) return
    checkpoint = video.currentTime
    if (last && sameCopy(last.copy, copy) && (last.kind === kind || kind === "position")) return
    if (kind === "view" && copy?.current === null) return
    last = { kind, copy }
    options.send(last)
  }
  function progress() {
    if (video.paused || video.ended || video.seeking) return
    if (last?.kind !== "view" || checkpoint === undefined || video.currentTime < checkpoint || video.currentTime - checkpoint >= 10) save("view")
  }
  const position = () => save("position")
  const stop = queue.onPanel(position)
  video.addEventListener("timeupdate", progress)
  video.addEventListener("pause", position)
  video.addEventListener("seeked", position)
  window.addEventListener("pagehide", position)
  return {
    edited: () => save("edit"),
    dispose() {
      stop()
      video.removeEventListener("timeupdate", progress)
      video.removeEventListener("pause", position)
      video.removeEventListener("seeked", position)
      window.removeEventListener("pagehide", position)
    }
  }
}
