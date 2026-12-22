import { afterEach, expect, test } from "bun:test"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { mountQueueRestoration } from "../../src/background/queue-restore/compose"
import type { Background } from "../../src/background/boot"
import type { QueueContext } from "../../src/background/queue-restore/saves"
import { readQueueCopy } from "../../src/page/parsers/queue-copy"
import { watchQueue } from "../../src/page/adapters/watch-queue"
import { isQueueCopy } from "../../src/shared/contracts/queue-copy"
import { browser, eventually, started } from "./world"

const running: Background[] = []
afterEach(async () => {
  for (const item of running.splice(0)) await item.dispose()
  fakeBrowser.reset()
})
const context: QueueContext = { acct: "signed-out", container: "default", private: false }
const copy = { order: ["queueVideoA"], current: { index: 0, seconds: 18.25 } }
if (!isQueueCopy(copy)) throw Error()
const watched = { kind: "view" as const, copy }
async function setup() {
  const world = browser({})
  await world.seed()
  world.tabs.open(1, "https://www.youtube.com/", { active: true })
  let reads = 0
  const mount = mountQueueRestoration({
    context: () => context,
    async inspect() {
      reads++
      return { kind: "waiting" }
    }
  })
  async function start() {
    const worker = world.worker(mount)
    running.push(worker.background)
    await started(worker)
    await worker.background.queues!.ready
    return worker
  }
  const worker = await start()
  const b = worker.background.queues!
  expect(await b.enable()).toBe(true)
  await b.signedOut(true)
  const q = (await b.track(context, crypto.randomUUID()))!
  expect(await q.capture(watched)).toBe("saved")
  return { worker, q, b, start, reads: () => reads }
}

test("only the browser startup listener can initiate automatic recovery in a freshly woken worker", async () => {
  const w = await setup()
  await w.worker.background.dispose()
  running.pop()
  const fresh = await w.start()
  expect(await fresh.background.queues?.list(context)).toMatchObject([{ copy }])
  expect(w.reads()).toBe(0)
  const startup = fresh.native.runtime.onStartup as unknown as { listeners: Set<() => void> }
  for (const listener of startup.listeners) listener()
  await eventually(() => w.reads() === 1, "one probe after browser startup")
  expect(await fresh.background.queues?.startup()).toBe("skipped")
  await fresh.hello(1)
  await eventually(() => w.reads() === 2, "the late YouTube tab triggers a second read")
})
for (const action of ["withdraw", "clear"]) {
  test(action + " erases queue activity before Settings receives confirmation", async () => {
    const { worker, q } = await setup()
    if (action === "withdraw") {
      expect(await worker.settings.call("ui.withdraw", { expected: { v: 1, at: 1 } })).toMatchObject({ kind: "answered", result: { kind: "withdrawn" } })
    } else {
      const review = await worker.settings.call("ui.clearAll", { action: "review", alsoSynced: false })
      if (review.kind !== "answered" || review.result.kind !== "reviewed") throw Error("Clear all review unavailable")
      expect(await worker.settings.call("ui.clearAll", { action: "confirm", review: review.result.review, alsoSynced: false })).toMatchObject({ kind: "answered", result: { erasure: "confirmed" } })
    }
    expect(await q.capture(watched)).toBe("blocked")
    expect(JSON.stringify(await fakeBrowser.storage.local.get(null))).not.toContain("queueVideoA")
    expect(JSON.stringify(await fakeBrowser.storage.local.get(null))).not.toContain("queueRestore")
    expect(JSON.stringify(await fakeBrowser.storage.sync.get(null))).not.toContain("queueRestore")
  })
}
test("a fresh worker finishes erasure interrupted by shutdown during consent withdrawal", async () => {
  const w = await setup()
  const before = await fakeBrowser.storage.local.get("queueRestore.v1")
  expect(await w.worker.settings.call("ui.withdraw", { expected: { v: 1, at: 1 } })).toMatchObject({ kind: "answered", result: { kind: "withdrawn" } })
  await w.worker.background.dispose()
  running.pop()
  await fakeBrowser.storage.local.set(before)
  const next = await w.start()
  expect(await next.background.queues?.list(context)).toEqual([])
  expect(JSON.stringify(await fakeBrowser.storage.local.get(null))).not.toContain("queueVideoA")
})
test("a paused reorder survives a new worker with new live entry IDs", async () => {
  const { q, worker, b } = await setup()
  const a = "queueVideoA",
    other = "queueVideoB"
  const row = (videoId: string, playlistSetVideoId: string) => ({ playlistPanelVideoRenderer: { videoId, playlistSetVideoId } })
  const data = { playlistId: "TLPQoriginal", totalVideos: 3, contents: [row(a, "first"), row(other, "middle"), row(a, "second")], currentIndex: 2 }
  const video = document.createElement("video")
  const observer = watchQueue({
    video,
    window,
    listId: data.playlistId,
    queue: { panel: () => [data], onPanel: () => () => {} },
    player: () => ({ videoId: a, seconds: 30.125 }),
    active: () => true,
    send: change => {
      void q.capture(change)
    }
  })
  observer.edited()
  data.contents = [row(a, "first"), row(a, "second"), row(other, "middle")]
  data.currentIndex = 1
  observer.edited()
  observer.dispose()
  await b.drain()
  await worker.background.dispose()
  running.pop()
  const target = { context, player: "watch" as const, tab: 42, document: "new", revision: "fresh" }
  let restored: ReturnType<typeof readQueueCopy>,
    sends = 0
  const mount = mountQueueRestoration({
    context: () => context,
    async inspect() {
      return restored ? { kind: "existing", ...target, copy: restored, paused: true } : { kind: "ready", ...target }
    },
    capability: {
      browser: "chrome",
      player: "watch",
      async openNeutral() {
        throw Error("unexpected tab")
      },
      async restorePaused(_, copy) {
        sends++
        const current = copy.current
        if (!current || !("index" in current)) throw Error("missing occurrence")
        const rebuilt = { playlistId: "TLPQrebuilt", totalVideos: copy.order.length, contents: copy.order.map((v, i) => row(v, "new" + i)), currentIndex: current.index }
        restored = readQueueCopy({ panel: () => [rebuilt], player: () => ({ videoId: copy.order[current.index]!, seconds: current.seconds }) }, rebuilt.playlistId)
      }
    }
  })
  const next = browser({}).worker(mount)
  running.push(next.background)
  await started(next)
  await next.background.queues!.ready
  expect(await next.background.queues!.startup()).toBe("restored")
  expect(sends).toBe(1)
  expect(restored).toEqual<unknown>({ order: [a, a, other], current: { index: 1, seconds: 30.125 } })
  expect(await next.background.queues!.list(context)).toHaveLength(1)
})
