import { expect, test } from "bun:test"
import type { TabView } from "../../shared/contracts/tab-view"
import { queueCheckpoints } from "./queue-checkpoints"

test("the queue observer stays quiet before consent, on standalone videos and after withdrawal", () => {
  const panel = document.createElement("ytd-playlist-panel-renderer")
  panel.setAttribute("playlist-type", "TLPQ")
  const player = document.createElement("div")
  player.id = "movie_player"
  const video = document.createElement("video")
  video.className = "html5-main-video"
  let seconds = 1,
    paused = false
  Object.defineProperties(video, { currentTime: { get: () => seconds }, paused: { get: () => paused } })
  player.append(video)
  document.body.append(player)
  let publish: (view: TabView | null) => void = () => {}
  const changes: unknown[] = []
  const stop = queueCheckpoints(
    document,
    {
      onView(fn) {
        publish = fn
        return () => {}
      }
    },
    kind => changes.push([kind, seconds])
  )
  const progress = () => video.dispatchEvent(new Event("timeupdate"))
  try {
    progress()
    publish({ site: "www", private: false, paused: false, queueGrant: crypto.randomUUID() } as TabView)
    progress()
    expect(changes).toEqual([])
    document.body.append(panel)
    publish(null)
    publish({ site: "www", private: false, paused: false, queueGrant: crypto.randomUUID() } as TabView)
    expect(changes.splice(0)).toEqual([["position", 1]])
    for (seconds = 1; seconds <= 25; seconds++) progress()
    paused = true
    video.dispatchEvent(new Event("pause"))
    seconds = 30.125
    video.dispatchEvent(new Event("seeked"))
    document.dispatchEvent(new Event("yt-playlist-data-updated"))
    window.dispatchEvent(new Event("pagehide"))
    video.dispatchEvent(new Event("ended"))
    panel.remove()
    document.dispatchEvent(new Event("yt-playlist-data-updated"))
    document.dispatchEvent(new Event("yt-playlist-data-updated"))
    publish(null)
    seconds = 52
    paused = false
    progress()
    video.dispatchEvent(new Event("pause"))
    expect(changes).toEqual([
      ["view", 1],
      ["view", 11],
      ["view", 21],
      ["position", 26],
      ["position", 30.125],
      ["position", 30.125],
      ["exit", 30.125],
      ["position", 30.125],
      ["position", 30.125]
    ])
  } finally {
    stop()
    panel.remove()
    player.remove()
  }
})
