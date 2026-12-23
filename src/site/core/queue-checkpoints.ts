import type { QueueActivity } from "../../shared/contracts/queue-routing"
import type { TabView } from "../../shared/contracts/tab-view"
import type { ExtLink } from "./extlink"

export function queueCheckpoints(doc: Document, link: Pick<ExtLink<TabView>, "onView">, send: (kind: QueueActivity["kind"]) => void) {
  let stop = () => {}
  let grant: string | undefined
  const unsubscribe = link.onView(view => {
    const next = view && !view.private && !view.paused && view.site === "www" ? view.queueGrant : undefined
    if (next === grant) return
    stop()
    grant = next
    if (!grant) return
    let last: number | undefined
    function hasQueue() {
      return new URLSearchParams(doc.location.search).get("list")?.startsWith("TLPQ") || !!doc.querySelector("ytd-playlist-panel-renderer[playlist-type='TLPQ']:not([hidden])")
    }
    function media(event: Event) {
      const video = event.target
      if (!(video instanceof HTMLVideoElement) || video.seeking || !video.matches("#movie_player video.html5-main-video")) return
      if (event.type === "timeupdate") {
        if (video.paused || video.ended || (last !== undefined && video.currentTime >= last && video.currentTime - last < 10)) return
        if (!hasQueue()) return
        last = video.currentTime
        send("view")
      } else {
        last = undefined
        if (hasQueue()) send("position")
      }
    }
    const position = () => {
      if (hasQueue()) send("position")
    }
    for (const name of ["timeupdate", "seeked", "pause"]) doc.addEventListener(name, media, true)
    doc.addEventListener("yt-playlist-data-updated", position, true)
    doc.defaultView?.addEventListener("pagehide", position)
    // The browser can restore a paused tab before this document receives its first grant.
    position()
    stop = () => {
      for (const name of ["timeupdate", "seeked", "pause"]) doc.removeEventListener(name, media, true)
      doc.removeEventListener("yt-playlist-data-updated", position, true)
      doc.defaultView?.removeEventListener("pagehide", position)
    }
  })
  return () => {
    unsubscribe()
    stop()
  }
}
