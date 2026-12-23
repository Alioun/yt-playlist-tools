import type { QueueProbe, QueueTargets } from "../../shared/contracts/queue-routing"

function media(doc: Document) {
  const players = doc.querySelectorAll("#movie_player")
  const root = players[0]
  if (players.length !== 1 || !root || root.matches(".ad-showing,.ytp-cast-connected,.remote-connected,.ytp-player-minimized")) return
  const videos = root.querySelectorAll("video")
  const video = videos[0]
  if (videos.length !== 1 || !video?.matches(".html5-main-video") || !video.currentSrc.startsWith("blob:https://www.youtube.com/")) return
  if (video.autoplay || video.loop || video.error || video.ended || video.seeking || !video.paused || video.played.length || video.readyState < 2 || !Number.isFinite(video.duration)) return
  if (video.remote && video.remote.state !== "disconnected") return
  return video
}

export function pausedQueueSeek(doc: Document) {
  let expiry: ReturnType<typeof setTimeout> | undefined
  let offer: { ticket: string; snapshot: string; video: HTMLVideoElement; src: string; href: string; expires: number } | undefined
  const lifetime = new AbortController()
  const stop = () => {
    clearTimeout(expiry)
    lifetime.abort()
    offer = undefined
  }
  const options = { capture: true, signal: lifetime.signal }
  for (const event of ["play", "seeking", "pointerdown", "keydown", "click", "yt-navigate-start"]) doc.addEventListener(event, stop, options)
  doc.addEventListener("yt-playlist-data-updated", () => {
    if (offer) stop()
  }, options)
  doc.defaultView?.addEventListener("pagehide", stop, options)
  return {
    stop,
    prepare(result: QueueProbe) {
      const q = result.view.queue
      if (offer || lifetime.signal.aborted || !result.grant || !q?.vod || q.playing || !q.complete || q.checkpoint?.current?.seconds !== 0) return result
      const url = new URL(doc.location.href)
      if (url.origin !== "https://www.youtube.com" || url.pathname !== "/watch" || doc.defaultView?.navigator.userActivation?.hasBeenActive) return result
      const params = url.searchParams
      if (params.getAll("v").length !== 1 || params.get("v") !== q.videoId || params.getAll("list").length !== 1 || params.get("list") !== q.listId) return result
      if (params.has("t") || params.has("start") || params.has("time_continue") || params.has("end")) return result
      const video = media(doc)
      if (!video || video.currentTime !== 0) return result
      const ticket = crypto.randomUUID()
      offer = { ticket, snapshot: JSON.stringify(result), video, src: video.currentSrc, href: url.href, expires: Date.now() + 3000 }
      expiry = setTimeout(stop, 3000)
      return { ...result, ticket }
    },
    async seek({ ticket, seconds }: QueueTargets["bg.queueSeek"]["payload"], inspect: () => Promise<QueueProbe | null>) {
      const target = offer
      if (!target || ticket !== target.ticket) return false
      if (seconds === null) {
        stop()
        return false
      }
      const current = await inspect()
      if (offer !== target) return false
      stop()
      if (Date.now() >= target.expires || doc.location.href !== target.href || JSON.stringify(current) !== target.snapshot) return false
      const { video, src } = target
      if (media(doc) !== video || video.currentSrc !== src || video.currentTime !== 0 || seconds >= video.duration) return false
      const ranges = video.seekable
      if (ranges.length !== 1 || ranges.start(0) > seconds || ranges.end(0) <= seconds) return false
      return new Promise<boolean>(resolve => {
        const events = new AbortController()
        const timer = setTimeout(fail, 2500)
        function finish(ok: boolean) {
          clearTimeout(timer)
          events.abort()
          resolve(ok)
        }
        function fail() {
          finish(false)
        }
        for (const name of ["play", "playing", "emptied", "error"]) video.addEventListener(name, fail, { signal: events.signal })
        video.addEventListener("seeked", () => finish(media(doc) === video && video.currentSrc === src && video.currentTime === seconds), { signal: events.signal })
        video.currentTime = seconds
      })
    }
  }
}
