import { expect, test } from "bun:test"
import { createLiveWwwQueue } from "./live-www-queue"
import { createWwwResolver } from "./www-resolver"
import { watchQueue } from "./watch-queue"
import type { QueueChange } from "../../shared/contracts/queue-copy"

test("checkpoints media time on playback and reads the exact paused seek, edit and exit without polling", () => {
  const panel = document.createElement("ytd-playlist-panel-renderer")
  const videoId = "queueVideoA",
    listId = "TLPQtest"
  Reflect.set(panel, "data", { playlistId: listId, currentIndex: 0, totalVideos: 1, contents: [{ playlistPanelVideoRenderer: { videoId, playlistSetVideoId: "entry" } }] })
  document.body.append(panel)
  const video = document.createElement("video")
  let seconds = 0,
    paused = true,
    active = true
  Object.defineProperties(video, { currentTime: { get: () => seconds }, paused: { get: () => paused } })
  const changes: QueueChange[] = []
  const watcher = watchQueue({
    queue: createLiveWwwQueue({ window, document, resolver: createWwwResolver(window) }),
    listId,
    video,
    window,
    active: () => active,
    player: () => ({ videoId, seconds }),
    send: change => changes.push(change)
  })
  try {
    document.dispatchEvent(new Event("yt-playlist-data-updated"))
    video.dispatchEvent(new Event("pause"))
    expect(changes).toHaveLength(0)
    paused = false
    for (seconds = 1; seconds <= 25; seconds++) video.dispatchEvent(new Event("timeupdate"))
    paused = true
    video.dispatchEvent(new Event("pause"))
    seconds = 30.125
    video.dispatchEvent(new Event("seeked"))
    document.dispatchEvent(new Event("yt-playlist-data-updated"))
    watcher.edited()
    seconds = 31
    window.dispatchEvent(new Event("pagehide"))
    active = false
    seconds = 40
    watcher.edited()
    expect(changes.map(c => [c.kind, c.copy?.current?.seconds])).toEqual([
      ["view", 1],
      ["view", 11],
      ["view", 21],
      ["position", 26],
      ["position", 30.125],
      ["edit", 30.125],
      ["position", 31]
    ])
  } finally {
    watcher.dispose()
    panel.remove()
  }
})
