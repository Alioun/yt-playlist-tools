import { expect, test } from "bun:test"
import { freezeJson } from "../../shared/contracts/json"
import { isQueueCopy, type QueueCopy } from "../../shared/contracts/queue-copy"
import { createQueueRestoration, pausedPlayer, type QueueProbe, type PausedCapability } from "./restore"
import type { QueueArea, QueueContext } from "./saves"

function area(): QueueArea {
  const data: Record<string, unknown> = {}
  return {
    async get(key) {
      return freezeJson(structuredClone({ [key]: data[key] }))
    },
    async set(items) {
      Object.assign(data, structuredClone(items))
    },
    async remove(keys) {
      for (const k of keys) delete data[k]
    }
  }
}
const context: QueueContext = { acct: "signed-out", container: "default", private: false }
const target = { context, player: "watch" as const, tab: 42, document: "document", revision: "untouched" }
const ready = { kind: "ready" as const, ...target }
const copy = { order: ["queueVideoA", "queueVideoB", "queueVideoA"], current: { index: 2, seconds: 30 } }
if (!isQueueCopy(copy)) throw Error()
const watched = { kind: "view" as const, copy }
async function setup(proof: "chrome" | "firefox" | "none" = "chrome") {
  let now = 1
  const local = area(),
    session = area(),
    ref = crypto.randomUUID()
  const state = {
    live: context as QueueContext | undefined,
    probe: ready as QueueProbe,
    allowed: true,
    reads: 0,
    opened: [] as unknown[],
    sent: [] as QueueCopy[],
    afterRead: () => {},
    afterSend: (value: QueueCopy) => {
      state.probe = { ...target, kind: "existing", copy: value, paused: true }
    }
  }
  const capability: PausedCapability = {
    browser: proof === "firefox" ? "firefox" : "chrome",
    player: "watch",
    async openNeutral(request) {
      state.opened.push(request)
      state.probe = ready
      return target.tab
    },
    async restorePaused(_, copy) {
      state.sent.push(copy)
      state.afterSend(copy)
    }
  }
  const create = (memory = session) =>
    createQueueRestoration({
      local,
      session: memory,
      now: () => now,
      allowed: () => state.allowed,
      context: () => state.live,
      browser: "chrome",
      rebuild: proof === "none" ? undefined : pausedPlayer(capability),
      async inspect() {
        state.reads++
        state.afterRead()
        return state.probe
      }
    })
  const b = create()
  await b.enable()
  await b.signedOut(true)
  const q = (await b.track(context, ref))!
  await q.capture(watched)
  return { create, b, state, q, ref, tick: (delta = 1) => (now += delta) }
}
test("a restart and popup request share one rebuild, then read back the repeated occurrence and keep one save", async () => {
  const { b, state, ref, create, tick } = await setup()
  tick()
  const other = (await b.track(context, crypto.randomUUID()))!
  await other.capture({ kind: "edit", copy: { ...watched.copy, current: null } })
  const restarted = create()
  expect(state.reads).toBe(0)
  const first = restarted.startup()
  expect(await restarted.manual(context, ref, 1)).toBe("busy")
  expect(await first).toBe("restored")
  expect(await restarted.startup()).toBe("skipped")
  expect(await create().startup()).toBe("skipped")
  expect(state.sent).toEqual([watched.copy])
  expect(await restarted.list(context)).toMatchObject([
    { ref, viewed: 1, saved: 1, status: "current" },
    { viewed: null, edited: 2 }
  ])
  expect(await create(area()).startup()).toBe("restored")
  expect(state.sent).toHaveLength(1)
})
test("waiting for an unloaded tab never opens a second tab or steals focus", async () => {
  const { b, state } = await setup()
  state.probe = { kind: "waiting" }
  expect(await b.startup()).toBe("waiting")
  expect(state.opened).toHaveLength(0)
  state.probe = ready
  expect(await b.nativeReady()).toBe("restored")
  expect(await b.nativeReady()).toBe("skipped")
  expect(state.opened).toHaveLength(0)
  expect(state.sent).toHaveLength(1)
})
test("native recovery accepts the exact paused occurrence without a playback capability", async () => {
  for (const change of ["none", "time", "order", "occurrence", "playing"]) {
    const { b, state } = await setup("none")
    const saved = watched.copy
    state.probe = {
      ...target,
      kind: "existing",
      paused: change !== "playing",
      copy: {
        order: change === "order" ? [saved.order[1]!, saved.order[0]!, saved.order[2]!] : saved.order,
        current: { index: change === "occurrence" ? 0 : 2, seconds: change === "time" ? 0 : 30 }
      }
    }
    expect(await b.startup()).toBe(change === "none" ? "restored" : "unconfirmed")
    expect(state.opened).toHaveLength(0)
    expect(state.sent).toHaveLength(0)
  }
})
test("a matching paused queue arriving just before opening or rebuilding cancels the write", async () => {
  for (const opening of [true, false]) {
    const { b, state } = await setup()
    if (opening) state.probe = { kind: "absent", private: false, container: "default" }
    state.afterRead = () => {
      if (state.reads === 2) state.probe = { ...target, kind: "existing", paused: true, copy: watched.copy }
    }
    expect(await b.startup()).toBe("restored")
    expect(state.opened).toHaveLength(0)
    expect(state.sent).toHaveLength(0)
    expect(await b.list(context)).toMatchObject([{ status: "current", copy: watched.copy, viewed: 1 }])
  }
})
test("only a proved browser and player can open a neutral tab or change playback", async () => {
  for (const proof of ["none", "firefox", "chrome"] as const) {
    const { b, state } = await setup(proof)
    state.probe = { kind: "absent", container: "default", private: false }
    expect(await b.startup()).toBe(proof === "chrome" ? "restored" : "unsupported")
    expect(state.opened).toEqual(proof === "chrome" ? [{ container: "default", active: false }] : [])
    expect(state.sent.length).toBe(state.opened.length)
  }
  const { b, state } = await setup()
  state.probe = { ...ready, player: "miniplayer" }
  expect(await b.startup()).toBe("unsupported")
  expect(state.sent).toHaveLength(0)
})
test("a newer queue, tab replacement, private context or revoked access stops a pending rebuild", async () => {
  for (const cause of ["changed", "document", "context", "permission", "private", "erase"]) {
    const { b, state } = await setup()
    state.afterRead = () => {
      if (state.reads !== 2) return
      if (cause === "changed") state.probe = { kind: "changed" }
      if (cause === "document") state.probe = { ...ready, document: "different" }
      if (cause === "context") state.live = undefined
      if (cause === "permission") state.allowed = false
      if (cause === "private") state.live = { ...context, private: true }
      if (cause === "erase") void b.disable()
    }
    expect(await b.startup()).toBe("stopped")
    expect(state.sent).toHaveLength(0)
  }
})
test("a lost reply or wrong result never resends, even after a worker restart", async () => {
  for (const result of ["lost", "wrong", "playing", "partial"]) {
    const { b, state, ref, create } = await setup()
    state.afterSend = value => {
      if (result === "lost") throw Error("reply lost")
      state.probe = {
        ...target,
        kind: "existing",
        copy: result === "wrong" ? { ...value, current: { index: 0, seconds: 30 } } : result === "partial" ? { ...value, order: value.order.slice(1) } : value,
        paused: result !== "playing"
      }
    }
    expect(await b.startup()).toBe("unconfirmed")
    state.probe = ready
    const restarted = create(area())
    expect(await restarted.startup()).toBe("unconfirmed")
    const [row] = await restarted.list(context)
    expect(await restarted.manual(context, ref, row!.revision)).toBe("unconfirmed")
    expect(state.sent).toHaveLength(1)
  }
})
test("the latest save blocks automatic fallback after an ambiguous close or incomplete capture", async () => {
  for (const action of ["uncertain", "stale", "tie"]) {
    const { b, state, tick } = await setup()
    if (action !== "tie") tick()
    const ref = crypto.randomUUID()
    const q = (await b.track(context, ref))!
    await q.capture(watched)
    if (action === "uncertain") await q.close("uncertain")
    if (action === "stale") await q.capture({ kind: "edit", copy: null })
    expect(await b.startup()).toBe(action === "tie" ? "skipped" : "choice")
    expect(state.sent).toHaveLength(0)
    if (action === "stale") {
      expect(await b.manual(context, ref, 2)).toBe("choice")
      expect(await b.manual(context, ref, 2, true)).toBe("restored")
    }
  }
})
test("a neutral tab cannot receive video IDs before identity verification", async () => {
  const { b, state } = await setup()
  state.live = undefined
  state.probe = { kind: "absent", container: "default", private: false }
  expect(await b.startup()).toBe("stopped")
  expect(state.opened).toEqual([{ container: "default", active: false }])
  expect(state.sent).toHaveLength(0)
})
test("expiry during inspection blocks the batch and removes the expired copy", async () => {
  const { b, state, tick } = await setup()
  state.afterRead = () => {
    if (state.reads === 2) tick(7 * 86400000)
  }
  expect(await b.startup()).toBe("stopped")
  expect(state.sent).toHaveLength(0)
  expect(await b.list(context)).toEqual([])
})
test("a newer hidden queue never causes an older eligible queue to be sent", async () => {
  const { b, state, tick } = await setup()
  tick()
  const live = { ...context, container: "firefox-container-1" }
  state.live = live
  const q = (await b.track(live, crypto.randomUUID()))!
  await q.capture(watched)
  state.live = context
  expect(await b.startup()).toBe("stopped")
  expect(state.reads).toBe(0)
  expect(state.sent).toHaveLength(0)
})
