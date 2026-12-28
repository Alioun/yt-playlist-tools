import { expect, test } from "bun:test"
import { freezeJson } from "../../shared/contracts/json"
import { isQueueCopy } from "../../shared/contracts/queue-copy"
import { createQueueSaves, type QueueContext } from "./saves"
import { isAccountKey } from "../../shared/model/validation"
const acct = "synthetic_acct01",
  other = "synthetic_acct02"
if (!isAccountKey(acct) || !isAccountKey(other)) throw Error()
const context: QueueContext = { acct, container: "firefox-container-1", private: false }
const copy = { order: ["queueVideoA", "queueVideoB", "queueVideoA"], current: { index: 2, seconds: 30 } }
if (!isQueueCopy(copy)) throw Error()
const first = crypto.randomUUID(),
  second = crypto.randomUUID()
const watched = { kind: "view" as const, copy }
function setup() {
  let storage: Record<string, unknown> = {},
    writes = 0,
    now = 1,
    allowed = true,
    live: QueueContext | undefined = context
  let wait: Promise<void> | undefined
  let fail = false
  // The background answers reads from memory, and every reader gets the same frozen records.
  const area = {
    async get() {
      return freezeJson(structuredClone(storage))
    },
    async set(items: Record<string, unknown>) {
      writes++
      if (fail) {
        fail = false
        throw Error("disk full")
      }
      await wait
      storage = structuredClone(items)
    },
    async remove() {
      storage = {}
    }
  }
  let session: Record<string, unknown> = {}
  const create = () =>
    createQueueSaves({
      local: area,
      session: {
        async get() {
          return session
        },
        async set(items) {
          session = { ...session, ...structuredClone(items) }
        },
        async remove(keys) {
          for (const key of keys) delete session[key]
        }
      },
      now: () => now,
      allowed: () => allowed,
      context: () => live
    })
  return {
    create,
    book: create(),
    raw: () => JSON.stringify(storage),
    session: () => JSON.stringify(session),
    writes: () => writes,
    pause: (p: Promise<void>) => {
      wait = p
    },
    fail: () => (fail = true),
    tick: (delta = 1) => (now += delta),
    allow: (ok: boolean) => (allowed = ok),
    switch: (next?: QueueContext) => (live = next)
  }
}
test("requires local opt-in, current consent, access and a normal, verified context", async () => {
  const w = setup(),
    b = w.book
  expect(await b.track(context, first)).toBeUndefined()
  w.allow(false)
  expect(await b.enable()).toBe(false)
  w.allow(true)
  await b.enable()
  const q = (await b.track(context, first))!
  for (const next of [undefined, { ...context, private: true }, { ...context, container: "firefox-container-2" }, { ...context, acct: other }, { ...context, acct: "signed-out" as const }]) {
    w.switch(next)
    expect(await q.capture(watched)).toBe("blocked")
    expect(await b.list(context)).toEqual([])
  }
  w.switch(context)
  expect(await q.capture(watched)).toBe("saved")
  w.allow(false)
  expect(await b.list(context)).toEqual([])
  w.allow(true)
  const signedOut = { ...context, acct: "signed-out" as const }
  w.switch(signedOut)
  expect(await b.track(signedOut, second)).toBeUndefined()
  await b.signedOut(true)
  const out = (await b.track(signedOut, second))!
  await out.capture(watched)
  expect(await b.list(signedOut)).toHaveLength(1)
  await b.signedOut(false)
  expect(await out.capture(watched)).toBe("blocked")
  expect(w.raw()).not.toContain(second)
  w.switch(context)
  expect(await b.list(context)).toHaveLength(1)
  await b.removeAccount(acct)
  expect(w.raw()).not.toContain(first)
  expect(await q.capture(watched)).toBe("blocked")
})
test("preserves complete data through partial reads and a failed write, and expires after seven days of inactivity", async () => {
  const w = setup(),
    b = w.book
  await b.enable()
  const q = (await b.track(context, first))!
  expect(await q.capture({ kind: "position", copy })).toBe("ignored")
  await q.capture(watched)
  const writes = w.writes()
  w.tick()
  await q.capture({ kind: "position", copy })
  expect(w.writes()).toBe(writes)
  expect(await q.capture({ kind: "edit", copy: null })).toBe("stale")
  expect(await w.create().list(context)).toMatchObject([{ copy, status: "stale", viewed: 1, edited: 2 }])
  w.tick()
  await q.capture(watched)
  w.fail()
  expect(await q.capture({ kind: "edit", copy: { ...copy, current: { index: 0, seconds: 10 } } })).toBe("stale")
  expect(await w.create().list(context)).toMatchObject([{ copy, status: "stale" }])
  w.tick(7 * 86400000)
  expect(await b.list(context)).toEqual([])
  expect(w.raw()).not.toContain("queueVideo")
})
test("forget, finish and disable drain pending writes and retire old observers", async () => {
  for (const why of ["forget", "finished", "cleared", "tab-closed", "disable"] as const) {
    const w = setup(),
      b = w.book
    await b.enable()
    const q = (await b.track(context, first))!
    const pending = Promise.withResolvers<void>()
    w.pause(pending.promise)
    const writing = q.capture(watched)
    await new Promise(resolve => setTimeout(resolve, 0))
    const removed = why === "disable" ? b.disable() : q.close(why)
    const late = q.capture(watched)
    pending.resolve()
    await Promise.all([writing, removed, late])
    expect(w.raw()).not.toContain(first)
    if (why === "disable") {
      expect(w.raw()).toBe("{}")
      await b.enable()
    }
    expect(await q.capture(watched)).toBe("blocked")
    if (why === "forget") {
      expect(await b.track(context, first)).toBeUndefined()
      expect(await b.track(context, second)).toBeDefined()
      expect(await b.track(context, first, true)).toBeDefined()
    }
  }
})
test("combines overlapping playback events and forgets the queue across worker wakes", async () => {
  const w = setup()
  await w.book.enable()
  const q = (await w.book.track(context, first))!
  const before = w.writes()
  await Promise.all([10, 20, 30].map(seconds => q.capture({ kind: "view", copy: { ...watched.copy, current: { index: 2, seconds } } })))
  expect(w.writes() - before).toBe(1)
  expect(await w.book.list(context)).toMatchObject([{ copy: watched.copy }])
  await q.close("forget")
  expect(await w.create().track(context, first)).toBeUndefined()
})

test("account removal cancels a first save still waiting for its page response", async () => {
  const { book } = setup()
  await book.enable()
  const grant = (await book.preferences())!.grant
  if (context.acct === "signed-out") throw Error()
  await book.removeAccount(context.acct)
  expect(await book.track(context, first, false, grant)).toBeUndefined()
  expect(await book.list(context)).toEqual([])
})

const source = { tab: 1, window: 2, document: "test-document" }
test("position changes and ambiguous closes never renew the last edit or viewing time", async () => {
  const w = setup()
  await w.book.enable()
  const grant = (await w.book.preferences())!.grant
  const q = (await w.book.track(context, first, false, grant, source))!
  await q.capture(watched)
  w.tick(86_400_000)
  await q.capture({ kind: "edit", copy })
  w.tick(7 * 86_400_000 - 1)
  await q.capture({ kind: "position", copy: { ...watched.copy, current: { index: 2, seconds: 42 } } })
  const otherQueue = (await w.book.track(context, second, false, grant, source))!
  await otherQueue.capture(watched)
  await otherQueue.close("uncertain")
  expect(w.session()).toContain(first)
  expect(w.session()).not.toContain(second)
  expect(await w.book.list(context)).toHaveLength(2)
  w.tick()
  expect(await w.create().list(context)).toMatchObject([{ ref: second, status: "manual" }])
  expect(w.session()).not.toContain(first)
  expect(await q.capture({ kind: "position", copy })).toBe("ignored")
  expect(w.raw()).not.toContain(first)
})

test("a tab close respects a switched account and cannot revive the old queue on a delayed edit", async () => {
  const w = setup()
  await w.book.enable()
  const grant = (await w.book.preferences())!.grant
  const q = (await w.book.track(context, first, false, grant, source))!
  await q.capture(watched)
  const closed = () => w.book.reconcile(async () => () => "tab-closed")
  w.switch({ ...context, acct: other })
  await closed()
  w.switch(context)
  expect(await w.book.list(context)).toMatchObject([{ ref: first }])
  await closed()
  expect(await w.create().track(context, first, false, grant, source)).toBeUndefined()
  expect(await q.capture({ kind: "edit", copy })).toBe("blocked")
  expect(await w.book.list(context)).toEqual([])
  expect(w.session()).not.toContain(source.document)
})

test("an interrupted Forget finishes erasing the save before another worker offers it", async () => {
  const w = setup()
  await w.book.enable()
  const grant = (await w.book.preferences())!.grant
  const q = (await w.book.track(context, first, false, grant, source))!
  await q.capture(watched)
  w.fail()
  await expect(w.book.forget(context, first)).rejects.toThrow("disk full")
  const next = w.create()
  expect(await next.select()).toBeUndefined()
  expect(await next.list(context)).toEqual([])
  expect(await next.track(context, first, false, grant, source)).toBeUndefined()
  expect(w.raw()).not.toContain(first)
  expect(w.session()).not.toContain(source.document)
})
