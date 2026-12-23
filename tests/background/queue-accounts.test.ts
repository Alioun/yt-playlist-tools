import { afterEach, expect, test } from "bun:test"
import { fakeBrowser } from "wxt/testing/fake-browser"
import type { Background } from "../../src/background/boot"
import { mountQueueRestoration } from "../../src/background/queue-restore/compose"
import { mountLiveQueues } from "../../src/background/queue-restore/live"
import { createQueueSaves } from "../../src/background/queue-restore/saves"
import { isQueueCopy } from "../../src/shared/contracts/queue-copy"
import { isAccountKey } from "../../src/shared/model/validation"
import { acct, browser, started } from "./world"

let background: Background | undefined
afterEach(async () => {
  await background?.dispose()
  fakeBrowser.reset()
})

test("a verified signed-in tab can save queues without a playlist setup", async () => {
  const world = browser({})
  await world.seed()
  await fakeBrowser.storage.local.remove(`doc:setup:${acct}`)
  world.tabs.open(1, "https://www.youtube.com/", { active: true })
  const worker = world.worker(mountLiveQueues)
  background = worker.background
  await started(worker)
  await worker.settings.call("ui.queueRecovery", { action: "enable", value: true })
  expect(await worker.hello(1)).toMatchObject({ result: { acct, setup: { kind: "none" }, queueGrant: expect.any(String) } })
})

test.each(["queue", "setup"])("synced removal erases saves and revokes capture across an interrupted %s write", async interruption => {
  if (!isAccountKey(acct)) throw Error()
  const world = browser({})
  const name = `doc:setup:${acct}`
  world.tabs.open(1, "https://www.youtube.com/", { active: true })
  await world.seed({
    device: { id: "e2e-device", consent: { v: 2, at: 1 }, syncOn: true },
    sync: { joined: "history", pushed: { [name]: "gen-setup", "doc:settings": "gen-settings" }, status: "ok", editedSinceOff: false, everEdited: true }
  })
  const { local, session, sync } = fakeBrowser.storage
  const tombstone = { v: 1, gen: "removed", at: Date.now(), by: "remote", deleted: true }
  await sync.set({ "s:meta": { v: 1, id: "history", created: 1 }, [`s:setup:${acct}`]: tombstone, "s:settings": (await local.get("doc:settings"))["doc:settings"] })
  const context = { acct, container: "default", private: false }
  const queues = createQueueSaves({ local, session, now: Date.now, allowed: () => true, context: () => context })
  await queues.enable()
  const ref = crypto.randomUUID()
  const observer = await queues.track(context, ref, false, undefined, { tab: 1, window: 1, document: "test-document" })
  const copy = { order: ["queueVideoA"], current: null }
  if (!isQueueCopy(copy)) throw Error()
  expect(await observer?.capture({ kind: "edit", copy })).toBe("saved")
  const mount = mountQueueRestoration({ context: () => context, inspect: async () => ({ kind: "waiting" }) })
  async function start() {
    const worker = world.worker(mount)
    background = worker.background
    await started(worker)
    await background.lifecycle.owner()!.startSync()
    return worker
  }
  const set = local.set.bind(local)
  try {
    local.set = async items => {
      if (interruption === "queue" && "queueRestore.v1" in items) return
      await set(items)
      if (interruption === "setup" && name in items) throw Error("Stopped after saving the tombstone")
    }
    const first = await start()
    await first.background.dispose()
    expect((await local.get(name))[name]).toMatchObject({ gen: interruption === "queue" ? "gen-setup" : "removed" })
  } finally {
    local.set = set
  }
  const restarted = await start()
  expect((await local.get(name))[name]).toEqual(tombstone)
  expect(JSON.stringify(await local.get("queueRestore.v1"))).not.toContain("queueVideoA")
  expect(JSON.stringify(await session.get("queueRestore.tabs"))).not.toContain(ref)
  expect(await restarted.background.queues!.preferences()).toMatchObject({ grant: expect.any(String) })
  const hello = await restarted.hello(1)
  expect(hello).toMatchObject({ result: { acct, setup: { kind: "none" } } })
  expect(hello).not.toHaveProperty("result.queueGrant")
})

for (const interruption of ["none", "setup", "queue", "readback", "tabs", "retirement"]) {
  test(`account removal erases saves and revokes capture before retirement (interruption: ${interruption})`, async () => {
    const other = "BBBBBBBBBBBBBBBB"
    if (!isAccountKey(acct) || !isAccountKey(other)) throw Error()
    const world = browser({})
    await world.seed()
    world.tabs.open(1, "https://www.youtube.com/", { active: true })
    const context = { acct, container: "default", private: false }
    const sibling = { ...context, acct: other, container: "firefox-container-2" }
    const mount = mountQueueRestoration({ context: id => (id === sibling.container ? sibling : context), inspect: async () => ({ kind: "waiting" }) })
    async function start() {
      const worker = world.worker(mount)
      background = worker.background
      await started(worker)
      await worker.background.queues!.ready
      return worker
    }
    let worker = await start()
    const queues = worker.background.queues!
    await queues.enable()
    const grant = (await queues.preferences())!.grant
    const ref = crypto.randomUUID()
    const observer = (await queues.track(context, ref, false, grant, { tab: 1, window: 1, document: "test-document" }))!
    const copy = { order: ["queueVideoA"], current: null }
    if (!isQueueCopy(copy)) throw Error()
    expect(await observer.capture({ kind: "edit", copy })).toBe("saved")
    const kept = (await queues.track(sibling, crypto.randomUUID()))!
    const otherCopy = { order: ["queueVideoB"], current: null }
    if (!isQueueCopy(otherCopy)) throw Error()
    expect(await kept.capture({ kind: "edit", copy: otherCopy })).toBe("saved")
    const prepared = await worker.settings.call("ui.removeSetup", { action: "prepare", acct })
    if (prepared.kind !== "answered" || prepared.result.kind !== "confirm") throw Error("Account removal unavailable")
    const { local, session } = fakeBrowser.storage
    const pending = "pending:account-removal"
    const remove = local.remove.bind(local)
    const set = local.set.bind(local)
    const setSession = session.set.bind(session)
    try {
      local.remove = async keys => {
        if (interruption === "setup" && Array.isArray(keys) && keys.some(key => key === `doc:setup:${acct}`)) throw Error("Interrupted setup deletion")
        if (interruption === "retirement" && Array.isArray(keys) && keys.some(key => key === pending)) throw Error("Interrupted retirement")
        await remove(keys)
      }
      local.set = async items => {
        if (interruption === "queue" && "queueRestore.v1" in items) throw Error("Interrupted queue deletion")
        if (interruption === "readback" && "queueRestore.v1" in items) return
        await set(items)
      }
      session.set = async items => {
        if (interruption === "tabs" && "queueRestore.tabs" in items) return
        await setSession(items)
      }
      const result = await worker.settings.call("ui.removeSetup", { action: "confirm", token: prepared.result.token })
      expect(result).toMatchObject({ result: { kind: interruption === "none" ? "removed" : "refused" } })
    } finally {
      Object.assign(local, { remove, set })
      session.set = setSession
    }
    if (interruption !== "none") {
      expect(await local.get(pending)).toHaveProperty(pending)
      await worker.background.dispose()
      worker = await start()
    }
    expect(await local.get(pending)).toEqual({})
    expect(JSON.stringify(await local.get(null))).not.toContain("queueVideoA")
    expect(JSON.stringify(await fakeBrowser.storage.session.get("queueRestore.tabs"))).not.toContain(ref)
    const fresh = worker.background.queues!
    expect(await fresh.list(sibling)).toMatchObject([{ copy: otherCopy }])
    expect(await fresh.preferences(other)).toMatchObject({ grant: expect.any(String) })
    expect(await fresh.track(context, ref, false, grant)).toBeUndefined()
    const hello = await worker.hello(1)
    expect(hello).toMatchObject({ result: { acct, setup: { kind: "none" } } })
    expect(hello).not.toHaveProperty("result.queueGrant")
  })
}
