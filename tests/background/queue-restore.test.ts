import { pausedPlayer } from "../../src/background/queue-restore/restore"
import { afterEach, expect, test } from "bun:test"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { mountQueueRestoration } from "../../src/background/queue-restore/compose"
import type { Background } from "../../src/background/boot"
import type { QueueContext } from "../../src/background/queue-restore/saves"
import { readQueueCopy } from "../../src/page/parsers/queue-copy"
import { isQueueCopy } from "../../src/shared/contracts/queue-copy"
import { isAccountKey } from "../../src/shared/model/validation"
import { mountLiveQueues } from "../../src/background/queue-restore/live"
import { acct, build, extension, browser, eventually, started } from "./world"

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
      expect(await worker.settings.call("ui.withdraw", { expected: { v: 2, at: 1 } })).toMatchObject({ kind: "answered", result: { kind: "withdrawn" } })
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
  expect(await w.worker.settings.call("ui.withdraw", { expected: { v: 2, at: 1 } })).toMatchObject({ kind: "answered", result: { kind: "withdrawn" } })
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
  const edited = () => q.capture({ kind: "edit", copy: readQueueCopy({ panel: () => [data], player: () => ({ videoId: a, seconds: 30.125 }) }, data.playlistId) ?? null })
  await edited()
  data.contents = [row(a, "first"), row(a, "second"), row(other, "middle")]
  data.currentIndex = 1
  await edited()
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
    rebuild: pausedPlayer({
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
    })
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

test("the live worker grants capture only after opt-in and forget suppresses the same document after a worker wake", async () => {
  const world = browser({})
  await world.seed()
  const tab = world.tabs.open(1, "https://www.youtube.com/watch?v=queueVideoA&list=TLPQtest", { active: true })
  async function start() {
    const worker = world.worker(mountLiveQueues)
    running.push(worker.background)
    await started(worker)
    await worker.background.queues!.ready
    return worker
  }
  let w = await start()
  const hello = async () => ((await w.hello(1)) as { result: { queueGrant?: string } }).result.queueGrant
  expect(await hello()).toBeUndefined()
  const enable = (value: boolean) => w.settings.call("ui.queueRecovery", { action: "enable", value })
  expect(await enable(true)).toMatchObject({ kind: "answered", result: { enabled: true, signedOut: false } })
  let grant = await hello()
  if (!grant) throw Error("No grant for a signed-in tab with a setup")
  let playing = true,
    complete = true
  let probes = 0
  const receive = world.site.receive
  let account: string | null = acct
  world.site.receive = message => {
    const { kind, id } = message as { kind: string; id: string }
    if (kind !== "bg.queueProbe") return receive(message)
    probes++
    return {
      v: 1,
      build,
      id,
      kind,
      result: {
        document: "test",
        grant,
        acct: account,
        view: {
          kind: "view",
          session: account ? null : "a".repeat(64),
          queue: {
            listId: "TLPQtest",
            playing,
            videoId: "queueVideoA",
            current: "entry-1",
            title: "not stored",
            entries: [{ setVideoId: "entry-1", videoId: "queueVideoA" }],
            complete,
            checkpoint: complete ? copy : null
          }
        }
      }
    }
  }
  const activity = (document = "test", kind = "view") =>
    w.send(
      { v: 1, build, id: crypto.randomUUID(), kind: "tab.queueActivity", payload: { document, grant, kind } },
      { id: extension, url: tab.url, frameId: 0, tab: { id: 1, windowId: 1, incognito: false } }
    )
  const read = () => w.popup.call("ui.queueRecovery", { action: "read" })
  expect(await activity("old")).toMatchObject({ result: false })
  expect(await activity()).toMatchObject({ result: true })
  if (!isAccountKey(acct)) throw Error()
  const ref = (await w.background.queues!.list({ ...context, acct }))[0]!.ref
  expect(await read()).toMatchObject({ result: { verified: true, rows: [{ ref, copy, revision: 1 }] } })
  const local = JSON.stringify(await fakeBrowser.storage.local.get("queueRestore.v1"))
  expect(local).not.toContain("not stored")
  expect(local).not.toContain("TLPQtest")
  expect(JSON.stringify(await fakeBrowser.storage.sync.get(null))).not.toContain("queueVideoA")
  account = null
  expect(await activity()).toMatchObject({ result: false })
  expect(await read()).toMatchObject({ result: { verified: false, rows: [] } })
  account = acct
  expect(await w.popup.call("ui.queueRecovery", { action: "check", ref, revision: 1 })).toMatchObject({ result: { status: "unsupported" } })
  playing = false
  await w.background.dispose()
  running.pop()
  world.tabs.tabs.delete(1)
  w = await start()
  const before = probes
  expect(await w.background.queues!.startup()).toBe("waiting")
  expect(world.tabs.urls()).toEqual([])
  world.tabs.tabs.set(1, tab)
  Reflect.set(tab, "discarded", true)
  expect(await w.background.queues!.nativeReady()).toBe("waiting")
  expect(probes).toBe(before)
  Reflect.set(tab, "discarded", false)
  expect(await w.background.queues!.nativeReady()).toBe("restored")
  expect(await w.background.queues!.startup()).toBe("skipped")
  expect(await w.popup.call("ui.queueRecovery", { action: "check", ref, revision: 1 })).toMatchObject({ result: { status: "restored" } })
  complete = false
  await activity("test", "position")
  expect(await read()).toMatchObject({ result: { rows: [{ ref, copy, stale: true, revision: 2 }] } })
  complete = true
  expect(await w.popup.call("ui.queueRecovery", { action: "check", ref, revision: 2 })).toMatchObject({ result: { status: "partial" } })
  expect(await w.popup.call("ui.queueRecovery", { action: "check-older", ref, revision: 1 })).toMatchObject({ result: null })
  expect(await w.popup.call("ui.queueRecovery", { action: "check-older", ref, revision: 2 })).toMatchObject({
    result: { status: "restored", rows: [{ ref, copy, stale: true, revision: 2 }] }
  })
  expect(await w.popup.call("ui.queueRecovery", { action: "forget", ref, revision: 2 })).toMatchObject({ result: { rows: [] } })
  await w.background.dispose()
  running.pop()
  w = await start()
  complete = true
  playing = true
  await hello()
  expect(await activity()).toMatchObject({ result: false })
  expect(await read()).toMatchObject({ result: { rows: [] } })
  expect(await w.popup.call("ui.queueRecovery", { action: "save", ref: crypto.randomUUID() })).toMatchObject({ result: null })
  expect(await w.popup.call("ui.queueRecovery", { action: "save", ref })).toMatchObject({ result: { status: "saved", rows: [{ ref, copy }] } })
  expect(await enable(false)).toMatchObject({ result: { enabled: false } })
  expect(await fakeBrowser.storage.local.get("queueRestore.v1")).toEqual({})
  await enable(true)
  expect(await activity()).toMatchObject({ result: false })
  expect(await w.popup.call("ui.queueRecovery", { action: "enable", value: true })).toMatchObject({ result: null })
  expect(await w.settings.call("ui.queueRecovery", { action: "signed-out", value: true })).toMatchObject({ result: { signedOut: true } })
  account = null
  grant = (await w.background.queues!.preferences())!.grant
  expect(await activity()).toMatchObject({ result: true })
  expect(await read()).toMatchObject({ result: { rows: [{ copy }] } })
  account = acct
  expect(await read()).toMatchObject({ result: { rows: [] } })
  await w.settings.call("ui.queueRecovery", { action: "signed-out", value: false })
  expect(JSON.stringify(await fakeBrowser.storage.local.get("queueRestore.v1"))).not.toContain("queueVideoA")
  expect(world.tabs.urls()).toEqual([tab.url])
})

test("a new document must prove the same list before continuing a save, even when two paused copies match", async () => {
  const { worker, state, queue, send, read, ref } = await liveQueue()
  queue.playing = false
  state.document = "reopened"
  queue.listId = "TLPQdifferent"
  const check = () => worker.popup.call("ui.queueRecovery", { action: "check", ref, revision: 1 })
  expect(await check()).toMatchObject({ result: { status: "unsupported" } })
  queue.listId = "TLPQlive"
  expect(await check()).toMatchObject({ result: { status: "restored" } })
  queue.checkpoint = { ...copy, current: { index: 0, seconds: 0 } }
  await send("position", "reopened")
  expect(await read()).toMatchObject({ result: { rows: [{ ref, copy, revision: 1 }] } })
  queue.playing = true
  queue.checkpoint.current.seconds = 23
  expect(await send("view", "reopened")).toMatchObject({ result: true })
  expect(await read()).toMatchObject({ result: { rows: [{ ref, copy: queue.checkpoint, revision: 2 }] } })
  queue.listId = "TLPQdifferent"
  expect(await send("view", "reopened")).toMatchObject({ result: true })
  if (!isAccountKey(acct)) throw Error()
  expect(await worker.background.queues!.list({ ...context, acct })).toHaveLength(2)
})

async function liveQueue() {
  const world = browser({})
  await world.seed()
  const tab = world.tabs.open(1, "https://www.youtube.com/watch?v=queueVideoA&list=TLPQlive", { active: true })
  const worker = world.worker(mountLiveQueues)
  running.push(worker.background)
  await started(worker)
  const queues = worker.background.queues!
  await queues.ready
  await worker.settings.call("ui.queueRecovery", { action: "enable", value: true })
  const grant = (await queues.preferences())!.grant
  const queue = {
    listId: "TLPQlive",
    playing: true,
    videoId: "queueVideoA",
    current: "entry-1",
    title: "",
    entries: [{ setVideoId: "entry-1", videoId: "queueVideoA" }],
    complete: true,
    checkpoint: copy
  }
  const state = {
    document: "live",
    ending: undefined as "finished" | "cleared" | "missing" | undefined,
    acct,
    seek: undefined as ((seconds: number | null) => boolean) | undefined,
    prepare: () => {}
  }
  const receive = world.site.receive
  world.site.receive = message => {
    const { kind, id, payload } = message as { kind: string; id: string; payload: { prepare?: true; ticket?: string; seconds: number | null } }
    if (kind === "bg.queueSeek") {
      expect(payload.ticket).toBe("once")
      return { v: 1, build, id, kind, result: state.seek?.(payload.seconds) ?? false }
    }
    if (kind !== "bg.queueProbe") return receive(message)
    if (payload.prepare) state.prepare()
    const ending = state.ending && state.ending !== "missing" ? { kind: state.ending, listId: queue.listId } : undefined
    const view = { kind: "view", queue: state.ending ? null : queue, session: null, ...(ending ? { ending } : {}) }
    const offer = payload.prepare && state.seek ? { ticket: "once" } : {}
    return structuredClone({ v: 1, build, id, kind, result: { document: state.document, grant, acct: state.acct, view, ...offer } })
  }
  const send = (kind = "view", document = "live") =>
    worker.send(
      { v: 1, build, id: crypto.randomUUID(), kind: "tab.queueActivity", payload: { document, grant, kind } },
      { id: extension, url: tab.url, frameId: 0, tab: { id: tab.id, windowId: tab.windowId, incognito: false } }
    )
  expect(await send()).toMatchObject({ result: true })
  if (!isAccountKey(acct)) throw Error()
  const ref = (await queues.list({ ...context, acct }))[0]!.ref
  return { world, worker, state, queue, send, queues, tab, ref, read: () => worker.popup.call("ui.queueRecovery", { action: "read" }) }
}

test("Forget applies to the selected queue even when a checkpoint advanced it while the popup was open", async () => {
  const { worker, queue, send, read, ref } = await liveQueue()
  expect(await read()).toMatchObject({ result: { rows: [{ ref, revision: 1 }] } })
  queue.checkpoint = { ...copy, current: { index: 0, seconds: 29 } }
  await send()
  expect(await worker.popup.call("ui.queueRecovery", { action: "check", ref, revision: 1 })).toMatchObject({ result: null })
  expect(await read()).toMatchObject({ result: { rows: [{ ref, revision: 2 }] } })
  expect(await worker.popup.call("ui.queueRecovery", { action: "forget", ref, revision: 1 })).toMatchObject({ result: { rows: [] } })
  expect(await send()).toMatchObject({ result: false })
})

async function reopened() {
  const w = await liveQueue()
  w.state.document = "reopened"
  w.queue.playing = false
  Object.assign(w.queue, { vod: true, checkpoint: { ...copy, current: { index: 0, seconds: 0 } } })
  const seeks: (number | null)[] = []
  w.state.seek = seconds => {
    seeks.push(seconds)
    if (seconds !== null) w.queue.checkpoint.current.seconds = seconds
    return seconds !== null
  }
  return { ...w, seeks }
}

test("startup seeks a late native queue once and preserves the save across the first paused checkpoint", async () => {
  const { world, seeks, queues, tab, send, ref, queue, read } = await reopened()
  await fakeBrowser.storage.session.clear()
  Reflect.set(tab, "discarded", true)
  expect(await queues.startup()).toBe("waiting")
  Reflect.set(tab, "discarded", false)
  await send("position", "reopened")
  expect(seeks).toEqual([18.25])
  expect(queue.checkpoint).toEqual(copy)
  expect(await read()).toMatchObject({ result: { rows: [{ ref, revision: 1, copy }] } })
  expect(await queues.startup()).toBe("skipped")
  expect(await queues.nativeReady()).toBe("skipped")
  queue.checkpoint.current.seconds = 37
  expect(await send("position", "reopened")).toMatchObject({ result: true })
  expect(await read()).toMatchObject({ result: { rows: [{ ref, revision: 2, copy: queue.checkpoint }] } })
  world.tabs.open(12, "https://www.youtube.com/", { active: true })
  world.tabs.tabs.delete(tab.id)
  await send("exit", "reopened")
  expect(JSON.stringify(await fakeBrowser.storage.local.get("queueRestore.v1"))).not.toContain(ref)
})

test("only an unchanged, paused, zero-position VOD at startup can receive a seek", async () => {
  const { worker, ref, queues, queue, seeks, state } = await reopened()
  expect(await worker.popup.call("ui.queueRecovery", { action: "check", ref, revision: 1 })).toMatchObject({ result: { status: "unsupported" } })
  expect(seeks).toEqual([])
  state.prepare = () => {
    queue.checkpoint.current.seconds = 5
  }
  expect(await queues.startup()).toBe("stopped")
  expect(queue.checkpoint.current.seconds).toBe(5)
  expect(seeks).toEqual([])
})

for (const reason of ["permission", "document", "identity", "media", "playing", "moved", "entry", "partial"]) {
  test("startup refuses a changed native target before seeking: " + reason, async () => {
    const { queues, state, queue, seeks } = await reopened()
    if (reason === "media") Reflect.deleteProperty(queue, "vod")
    if (reason === "playing") queue.playing = true
    if (reason === "moved") queue.checkpoint.current.seconds = 3
    if (reason === "partial") Object.assign(queue, { complete: false, checkpoint: null })
    state.prepare = () => {
      if (reason === "permission") queues.stop()
      if (reason === "document") state.document = "replacement"
      if (reason === "identity") state.acct = "B".repeat(16)
      if (reason === "entry") queue.current = queue.entries[0]!.setVideoId = "different"
    }
    expect(await queues.startup()).not.toBe("restored")
    expect(seeks).toEqual([])
  })
}

for (const change of ["none", "occurrence", "order"]) {
  test("a paused restart must match the saved duplicate occurrence and order with " + change + " changed", async () => {
    const { queues, state, queue, send, seeks } = await reopened()
    const order = ["queueVideoA", "queueVideoB", "queueVideoA"]
    const select = (index: number, seconds: number) => {
      queue.entries = order.map((videoId, i) => ({ videoId, setVideoId: "entry-" + i }))
      queue.current = queue.entries[index]!.setVideoId
      queue.checkpoint = { order, current: { index, seconds } }
    }
    queue.playing = true
    select(2, 30.125)
    expect(await send("view", state.document)).toMatchObject({ result: true })
    state.document = "native"
    queue.playing = false
    if (change === "order") order.splice(0, 2, "queueVideoB", "queueVideoA")
    select(change === "occurrence" ? 0 : 2, 0)
    expect(await queues.startup()).toBe(change === "none" ? "restored" : "stopped")
    expect(seeks).toEqual(change === "none" ? [30.125] : [])
  })
}

test("a manual check waiting for a tab never turns into an automatic seek", async () => {
  const { queues, tab, ref, seeks } = await reopened()
  if (!isAccountKey(acct)) throw Error()
  Reflect.set(tab, "discarded", true)
  expect(await queues.manual({ ...context, acct }, ref, 1)).toBe("waiting")
  Reflect.set(tab, "discarded", false)
  expect(await queues.nativeReady()).toBe("stopped")
  expect(seeks).toEqual([])
})

test("a successful seek reply needs exact paused readback before reporting recovery", async () => {
  const { queues, state, queue } = await reopened()
  state.seek = () => {
    queue.checkpoint.current.seconds = 18
    return true
  }
  expect(await queues.startup()).toBe("unconfirmed")
  expect(await queues.nativeReady()).toBe("skipped")
})

test("withdrawal cancels a pending seek and a late reply cannot restore the save", async () => {
  const { queues, state } = await reopened()
  const calls: (number | null)[] = []
  state.seek = seconds => {
    calls.push(seconds)
    if (seconds !== null) void queues.disable()
    return true
  }
  expect(await queues.startup()).toBe("stopped")
  expect(calls).toEqual([18.25, null])
  expect(await queues.preferences()).toBeNull()
})

for (const ending of ["finished", "cleared"] as const) {
  test("a verified " + ending + " queue is deleted after browser session bindings expire", async () => {
    const { state, send, read, ref } = await liveQueue()
    await fakeBrowser.storage.session.clear()
    state.document = "reopened"
    state.ending = ending
    expect(await send("position", "live")).toMatchObject({ result: false })
    expect(await read()).toMatchObject({ result: { rows: [{ ref }] } })
    expect(await send("position", "reopened")).toMatchObject({ result: true })
    expect(await read()).toMatchObject({ result: { rows: [] } })
  })

  test("a verified " + ending + " queue stays deleted across delayed events", async () => {
    const { state, queue, send, read, ref } = await liveQueue()
    state.ending = "missing"
    await send("position")
    expect(await read()).toMatchObject({ result: { rows: [{ ref }] } })
    state.ending = ending
    await send("position", "old-document")
    expect(await read()).toMatchObject({ result: { rows: [{ ref }] } })
    expect(await send("position")).toMatchObject({ result: true })
    state.ending = undefined
    expect(await send()).toMatchObject({ result: false })
    expect(await read()).toMatchObject({ result: { rows: [] } })
    queue.listId = "TLPQanother"
    expect(await send()).toMatchObject({ result: true })
    expect(await read()).toMatchObject({ result: { rows: [{ copy }] } })
  })
}

test("a page exit only deletes the save when its own tab disappears and the window survives", async () => {
  const { world, tab, send, read, ref } = await liveQueue()
  await send("exit")
  expect(await read()).toMatchObject({ result: { rows: [{ ref }] } })
  world.tabs.open(12, "https://www.youtube.com/", { active: true })
  world.tabs.tabs.delete(tab.id)
  await send("exit", "other-document")
  expect(JSON.stringify(await fakeBrowser.storage.local.get("queueRestore.v1"))).toContain(ref)
  await send("exit")
  expect(JSON.stringify(await fakeBrowser.storage.local.get("queueRestore.v1"))).not.toContain(ref)
  expect(JSON.stringify(await fakeBrowser.storage.session.get("queueRestore.tabs"))).not.toContain(ref)
})

test("a missing window leaves the save for manual recovery and blocks automatic startup", async () => {
  const { world, tab, queues, send, ref } = await liveQueue()
  world.tabs.tabs.delete(tab.id)
  await send("exit")
  expect(await queues.startup()).toBe("choice")
  if (!isAccountKey(acct)) throw Error()
  expect(await queues.list({ ...context, acct })).toMatchObject([{ ref, status: "manual", copy }])
})

test("the popup checks a missed individual close after a worker wake", async () => {
  const { world, tab, worker, ref } = await liveQueue()
  await worker.background.dispose()
  running.pop()
  world.tabs.open(12, "https://www.youtube.com/", { active: true })
  world.tabs.tabs.delete(tab.id)
  const fresh = world.worker(mountLiveQueues)
  running.push(fresh.background)
  await started(fresh)
  await fresh.popup.call("ui.queueRecovery", { action: "read" })
  expect(JSON.stringify(await fakeBrowser.storage.local.get("queueRestore.v1"))).not.toContain(ref)
})
