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
    let last: number | undefined,
      seen = false
    function hasQueue() {
      return new URLSearchParams(doc.location.search).get("list")?.startsWith("TLPQ") || !!doc.querySelector("ytd-playlist-panel-renderer[playlist-type='TLPQ']:not([hidden])")
    }
    function media(event: Event) {
      const video = event.target
      if (!(video instanceof HTMLVideoElement) || video.seeking || !video.matches("#movie_player video.html5-main-video")) return
      if (event.type === "timeupdate") {
        if (video.paused || video.ended || (last !== undefined && video.currentTime >= last && video.currentTime - last < 10)) return
        if (!hasQueue()) return
        seen = true
        last = video.currentTime
        send("view")
      } else {
        last = undefined
        position()
      }
    }
    function position() {
      const present = hasQueue()
      if (present || seen) send("position")
      seen = present
    }
    const exit = (event: PageTransitionEvent) => {
      if (seen || hasQueue()) send(event.persisted ? "position" : "exit")
    }
    const events = ["timeupdate", "seeked", "pause", "ended"]
    for (const name of events) doc.addEventListener(name, media, true)
    doc.addEventListener("yt-playlist-data-updated", position, true)
    doc.defaultView?.addEventListener("pagehide", exit)
    // The browser can restore a paused tab before this document receives its first grant.
    position()
    stop = () => {
      for (const name of events) doc.removeEventListener(name, media, true)
      doc.removeEventListener("yt-playlist-data-updated", position, true)
      doc.defaultView?.removeEventListener("pagehide", exit)
    }
  })
  return () => {
    unsubscribe()
    stop()
  }
}
