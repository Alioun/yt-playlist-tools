import { expect, test } from "bun:test"
import { card, firstVideo, secondVideo } from "../../../tools/fixtures/items-www/specimens"
import { queueTargets, type QueueProbe } from "../../shared/contracts/queue-routing"
import type { TabView } from "../../shared/contracts/tab-view"
import { recogniseWwwItem } from "./items-www"
import { queueCheckpoints, type EditCheck } from "./queue-checkpoints"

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

function paused(order: string[], listId = "TLPQtest", overrides: Record<string, unknown> = {}) {
  const queue = {
    listId, playing: false, complete: true, title: "", videoId: firstVideo, current: "entry-0",
    entries: order.map((videoId, i) => ({ videoId, setVideoId: "entry-" + i })),
    checkpoint: { order, current: { index: 0, seconds: 27 } },
    ...overrides
  }
  const probe = { document: "test", grant: "test", acct: "A".repeat(16), view: { kind: "view", queue, session: null } }
  if (!queueTargets["bg.queueProbe"].result(probe)) throw Error("Invalid queue fixture")
  return probe
}

function nativeQueue() {
  const panel = document.createElement("ytd-playlist-panel-renderer")
  panel.setAttribute("playlist-type", "TLPQ")
  document.body.append(panel)
  const row = card("ytd-playlist-panel-video-renderer", secondVideo, panel)
  row.button.setAttribute("aria-label", "Remove from queue")
  const target = card("yt-lockup-view-model", secondVideo)
  const overlay = document.createElement("yt-thumbnail-hover-overlay-toggle-actions-view-model")
  target.element.append(overlay)
  overlay.append(target.button)
  target.button.setAttribute("aria-label", "Add to queue")
  const view = { site: "www", private: false, paused: false, queueGrant: "test", acct: "A".repeat(16) } as TabView
  let publish: (view: TabView | null) => void = () => {}
  let live: QueueProbe | null = paused([firstVideo])
  const changes: string[] = []
  const checks: EditCheck[] = []
  const stop = queueCheckpoints(document, {
    onView(fn) { publish = fn; fn(view); return () => {} }
  }, (kind, check) => {
    changes.push(kind)
    if (check) checks.push(check)
  }, { items: { recognise: recogniseWwwItem }, inspect: async () => live })
  return {
    view, publish, changes, checks, target, row,
    click(control: Element = target.button) {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true })
      Object.defineProperty(event, "isTrusted", { value: true })
      control.dispatchEvent(event)
    },
    async update(next: QueueProbe | null) {
      live = next
      document.dispatchEvent(new Event("yt-playlist-data-updated"))
      await new Promise(resolve => setTimeout(resolve, 0))
    },
    dispose() { stop(); panel.remove(); target.element.remove() }
  }
}

test("a trusted native append or unique removal saves the paused queue once without a view", async () => {
  const f = nativeQueue()
  const added = paused([firstVideo, secondVideo])
  try {
    f.click()
    await f.update(added)
    await f.update(added)
    f.click(f.row.button)
    await f.update(paused([firstVideo]))
    expect(f.changes).toEqual(["position", "edit", "position", "edit"])
    expect(f.checks[1]?.(paused([firstVideo]))).toBe(true)
    expect(f.checks[1]?.(paused([firstVideo], "TLPQother"))).toBe(false)
    document.dispatchEvent(new Event("yt-navigate-start"))
    expect(f.checks[1]?.(paused([firstVideo]))).toBe(false)
  } finally { f.dispose() }
})

test("hydration, synthetic clicks, row navigation, refresh and late or unrelated changes never claim a queue", async () => {
  const f = nativeQueue()
  const base = paused([firstVideo]), added = paused([firstVideo, secondVideo])
  try {
    await f.update(added)
    for (const action of [
      () => f.target.button.click(),
      () => f.click(f.row.element),
      () => { f.click(); document.dispatchEvent(new Event("yt-navigate-start")) },
      () => { f.click(); f.publish(null); f.publish(f.view) },
      () => { f.click(); f.publish({ ...f.view, acct: "B".repeat(16) } as TabView); f.publish(f.view) }
    ]) {
      await f.update(base)
      action()
      await f.update(added)
    }
    const order = [firstVideo, secondVideo]
    for (const next of [
      base, null, paused([firstVideo, firstVideo]), paused(order, "TLPQother"), paused([...order, secondVideo]),
      paused(order, "TLPQtest", { complete: false, checkpoint: null }),
      paused(order, "TLPQtest", { playing: true }),
      paused(order, "TLPQtest", { current: "replaced", entries: [{ videoId: firstVideo, setVideoId: "replaced" }, { videoId: secondVideo, setVideoId: "entry-1" }] })
    ]) {
      await f.update(base)
      f.click()
      await f.update(next)
      await f.update(added)
    }
    await f.update(null)
    f.click()
    await f.update(added)
    await f.update(base)
    f.click()
    const late = f.update(added)
    f.publish(null)
    f.publish(f.view)
    await late
    await f.update(paused([firstVideo, secondVideo, secondVideo]))
    f.click(f.row.button)
    await f.update(added)
    expect(new Set(f.changes)).toEqual(new Set(["position"]))
  } finally { f.dispose() }
})
